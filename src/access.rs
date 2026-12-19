use super::*;
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier, password_hash::SaltString};
use rusqlite::{OptionalExtension, params};

#[derive(Clone)]
pub struct Session {
    pub name: String,
    pub role: String,
    generation: i64,
    expires: Instant,
}
pub struct Grant {
    pub source: String,
    pub legacy: bool,
    pub write: bool,
    pub download: bool,
}
pub fn init(db: &Store) -> rusqlite::Result<()> {
    db.0.execute_batch("
 CREATE TABLE IF NOT EXISTS users(name TEXT PRIMARY KEY, hash TEXT NOT NULL, role TEXT NOT NULL, enabled INTEGER DEFAULT 1, generation INTEGER DEFAULT 1);
 CREATE TABLE IF NOT EXISTS agent_keys(id INTEGER PRIMARY KEY, name TEXT NOT NULL, digest BLOB UNIQUE NOT NULL, writable INTEGER NOT NULL, download INTEGER NOT NULL, issuer TEXT NOT NULL, created TEXT DEFAULT CURRENT_TIMESTAMP, last_used TEXT, revoked INTEGER DEFAULT 0);")
}
fn forbidden() -> Error {
    Error(StatusCode::FORBIDDEN, "当前账号无此权限".into())
}
pub fn secret() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}
pub fn sid(h: &HeaderMap) -> Result<&str, Error> {
    h.get(header::COOKIE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| {
            v.split(';')
                .find_map(|p| p.trim().strip_prefix("desk_session="))
        })
        .ok_or_else(unauthorized)
}
pub fn user(s: &App, h: &HeaderMap) -> Result<Session, Error> {
    let u = s
        .session
        .lock()
        .unwrap()
        .get(sid(h)?)
        .cloned()
        .ok_or_else(unauthorized)?;
    if u.expires <= Instant::now() {
        return Err(unauthorized());
    }
    if u.name != "admin"
        && !s.db.lock().unwrap().0.query_row(
            "SELECT EXISTS(SELECT 1 FROM users WHERE name=? AND generation=? AND enabled=1)",
            params![u.name, u.generation],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Err(unauthorized());
    }
    Ok(u)
}
pub fn admin(s: &App, h: &HeaderMap) -> Result<Session, Error> {
    let u = user(s, h)?;
    if u.role != "admin" {
        return Err(forbidden());
    }
    Ok(u)
}
pub async fn authenticate(s: &App, v: &Value) -> Result<String, Error> {
    let name = if v.get("username").is_none() {
        "admin"
    } else {
        required(v, "username", 48)?
    }
    .to_ascii_lowercase();
    let p = required(v, "password", 512)?.to_string();
    let failed = || {
        Error(
            StatusCode::UNAUTHORIZED,
            "账号或密码错误，或账号已停用".into(),
        )
    };
    let (role, generation) = if name == "admin" {
        if !bool::from(
            Sha256::digest(p.as_bytes())
                .as_slice()
                .ct_eq(s.password.as_slice()),
        ) {
            return Err(failed());
        }
        ("admin".to_string(), 0)
    } else {
        let (hash, role, generation): (String, String, i64) =
            s.db.lock()
                .unwrap()
                .0
                .query_row(
                    "SELECT hash,role,generation FROM users WHERE name=? AND enabled=1",
                    [&name],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?
                .ok_or_else(failed)?;
        let ok = tokio::task::spawn_blocking(move || {
            PasswordHash::new(&hash).is_ok_and(|hash| {
                Argon2::default()
                    .verify_password(p.as_bytes(), &hash)
                    .is_ok()
            })
        })
        .await
        .map_err(|_| failed())?;
        if !ok {
            return Err(failed());
        }
        (role, generation)
    };
    let id = secret();
    let mut sessions = s.session.lock().unwrap();
    sessions.retain(|_, u| u.expires > Instant::now());
    sessions.insert(
        id.clone(),
        Session {
            name,
            role,
            generation,
            expires: Instant::now() + Duration::from_secs(28800),
        },
    );
    Ok(id)
}
pub fn grant(s: &App, h: &HeaderMap) -> Result<Grant, Error> {
    let token = h
        .get(header::AUTHORIZATION)
        .and_then(|x| x.to_str().ok())
        .and_then(|x| x.strip_prefix("Bearer "))
        .ok_or_else(unauthorized)?;
    if s.mcp_token.as_ref().is_some_and(|t| equal(token, t)) {
        return Ok(Grant {
            source: "mcp:env".into(),
            legacy: true,
            write: true,
            download: false,
        });
    }
    let digest = Sha256::digest(token.as_bytes());
    let db = s.db.lock().unwrap();
    let grant=db.0.query_row("UPDATE agent_keys SET last_used=CURRENT_TIMESTAMP WHERE digest=? AND revoked=0 RETURNING id,name,writable,download",[digest.as_slice()],|r|Ok(Grant{source:format!("mcp:{}:{}",r.get::<_,i64>(0)?,r.get::<_,String>(1)?),legacy:false,write:r.get(2)?,download:r.get(3)?})).optional()?.ok_or_else(unauthorized)?;
    Ok(grant)
}
pub async fn list(State(s): State<App>, h: HeaderMap) -> Result<Json<Value>, Error> {
    admin(&s, &h)?;
    let db = s.db.lock().unwrap();
    let mut users = vec![json!({"name":"admin","role":"admin","enabled":true})];
    let mut q =
        db.0.prepare("SELECT name,role,enabled FROM users ORDER BY name")?;
    for row in q.query_map([],|r|Ok(json!({"name":r.get::<_,String>(0)?,"role":r.get::<_,String>(1)?,"enabled":r.get::<_,bool>(2)?})))?{users.push(row?)}
    let mut q=db.0.prepare("SELECT id,name,writable,download,issuer,created,last_used,revoked FROM agent_keys ORDER BY id DESC")?;
    let keys=q.query_map([],|r|Ok(json!({"id":r.get::<_,i64>(0)?,"name":r.get::<_,String>(1)?,"write":r.get::<_,bool>(2)?,"download":r.get::<_,bool>(3)?,"issuer":r.get::<_,String>(4)?,"created":r.get::<_,String>(5)?,"last_used":r.get::<_,Option<String>>(6)?,"revoked":r.get::<_,bool>(7)?})))?.collect::<Result<Vec<_>,_>>()?;
    Ok(Json(
        json!({"users":users,"keys":keys,"legacy":s.mcp_token.is_some()}),
    ))
}
pub async fn manage(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> Result<Json<Value>, Error> {
    mutating(&s, &h)?;
    let issuer = admin(&s, &h)?.name;
    let op = required(&v, "action", 32)?;
    let flag = |k: &str| v[k].as_bool().ok_or_else(|| bad("请选择权限或启用状态"));
    if op == "issue_key" {
        let name = required(&v, "name", 80)?;
        let token = format!("releasegate_{}", secret());
        let digest = Sha256::digest(token.as_bytes());
        let db = s.db.lock().unwrap();
        db.0.execute(
            "INSERT INTO agent_keys(name,digest,writable,download,issuer) VALUES(?,?,?,?,?)",
            params![
                name,
                digest.as_slice(),
                flag("write")?,
                flag("download")?,
                issuer
            ],
        )?;
        return Ok(Json(json!({"id":db.0.last_insert_rowid(),"key":token})));
    }
    let changed = if op == "revoke_key" {
        s.db.lock().unwrap().0.execute(
            "UPDATE agent_keys SET revoked=1 WHERE id=? AND revoked=0",
            [integer(&v, "id")?],
        )?
    } else {
        let name = required(&v, "name", 48)?.to_ascii_lowercase();
        if name == "admin"
            || name == issuer
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        {
            return Err(bad(
                "不能修改初始账号或自己，用户名仅支持英文、数字、点、下划线和短横线",
            ));
        }
        match op {
            "enable_user" => s.db.lock().unwrap().0.execute(
                "UPDATE users SET enabled=?,generation=generation+1 WHERE name=?",
                params![flag("enabled")?, name],
            )?,
            "create_user" | "reset_password" => {
                let p = required(&v, "password", 512)?.to_owned();
                if p.len() < 16 || p != v["password"] {
                    return Err(bad("密码至少 16 字节，首尾不能有空格"));
                }
                let hash = tokio::task::spawn_blocking(move || {
                    let salt = SaltString::encode_b64(uuid::Uuid::new_v4().as_bytes())?;
                    Argon2::default()
                        .hash_password(p.as_bytes(), &salt)
                        .map(|x| x.to_string())
                })
                .await
                .map_err(|_| bad("密码处理失败"))?
                .map_err(|_| bad("密码处理失败"))?;
                admin(&s, &h)?;
                let db = s.db.lock().unwrap();
                if op == "create_user" {
                    let role = required(&v, "role", 16)?;
                    if !["admin", "reviewer"].contains(&role) {
                        return Err(bad("角色无效"));
                    }
                    db.0.execute(
                        "INSERT OR IGNORE INTO users(name,hash,role) VALUES(?,?,?)",
                        params![name, hash, role],
                    )?
                } else {
                    db.0.execute(
                        "UPDATE users SET hash=?,generation=generation+1 WHERE name=?",
                        params![hash, name],
                    )?
                }
            }
            _ => return Err(bad("未知管理操作")),
        }
    };
    if changed == 0 {
        return Err(conflict("账号重复、对象不存在或已撤销，请刷新后重试"));
    }
    Ok(Json(json!({"ok":true})))
}
