mod access;
use access::user;
mod mcp;
mod store;
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderMap, StatusCode, header},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    env,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use store::{Store, integer, required};
use subtle::ConstantTimeEq;

#[derive(Clone, Copy, PartialEq)]
pub enum Actor {
    Admin,
    Reviewer,
    Mcp,
}
#[derive(Debug)]
pub struct Error(pub StatusCode, pub String);
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error":self.1}))).into_response()
    }
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        eprintln!("Database error: {e:?}");
        Error(StatusCode::INTERNAL_SERVER_ERROR, "数据库操作失败".into())
    }
}
fn bad(s: &str) -> Error {
    Error(StatusCode::BAD_REQUEST, s.into())
}
fn conflict(s: &str) -> Error {
    Error(StatusCode::CONFLICT, s.into())
}
fn unauthorized() -> Error {
    Error(StatusCode::UNAUTHORIZED, "请先登录".into())
}

#[derive(Clone)]
pub struct App {
    db: Arc<Mutex<Store>>,
    password: Arc<[u8; 32]>,
    session: Arc<Mutex<std::collections::HashMap<String, access::Session>>>,
    login: Arc<Mutex<(Instant, u32)>>,
    pub mcp_token: Option<String>,
    origin: String,
    secure: bool,
    repos: [String; 2],
    branches: [String; 2],
    client: reqwest::Client,
    github_token: Option<String>,
}
fn equal(a: &str, b: &str) -> bool {
    let a = Sha256::digest(a.as_bytes());
    let b = Sha256::digest(b.as_bytes());
    bool::from(a.ct_eq(&b))
}
fn mutating(s: &App, h: &HeaderMap) -> Result<(), Error> {
    if h.get("x-desk-request").and_then(|x| x.to_str().ok()) != Some("1")
        || h.get(header::ORIGIN)
            .is_some_and(|x| x.to_str().ok() != Some(&s.origin))
        || h.get("sec-fetch-site").is_some_and(|x| x == "cross-site")
    {
        return Err(Error(StatusCode::FORBIDDEN, "请求来源无效".into()));
    }
    Ok(())
}
fn cookie(s: &App, id: &str, max: u32) -> String {
    format!(
        "desk_session={id}; HttpOnly; SameSite=Strict; Path=/; Max-Age={max}{}",
        if s.secure { "; Secure" } else { "" }
    )
}
async fn login(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> Result<Response, Error> {
    mutating(&s, &h)?;
    {
        let mut gate = s.login.lock().unwrap();
        if gate.0.elapsed() >= Duration::from_secs(60) {
            *gate = (Instant::now(), 0)
        }
        if gate.1 >= 15 {
            return Err(Error(
                StatusCode::TOO_MANY_REQUESTS,
                "尝试次数过多，请稍后重试".into(),
            ));
        }
        gate.1 += 1;
    }
    let id = access::authenticate(&s, &v).await?;
    s.login.lock().unwrap().1 = 0;
    Ok((
        [(header::SET_COOKIE, cookie(&s, &id, 28800))],
        Json(json!({"ok":true})),
    )
        .into_response())
}
async fn logout(State(s): State<App>, h: HeaderMap) -> Result<Response, Error> {
    mutating(&s, &h)?;
    s.session.lock().unwrap().remove(access::sid(&h)?);
    Ok((
        [(header::SET_COOKIE, cookie(&s, "", 0))],
        Json(json!({"ok":true})),
    )
        .into_response())
}
pub fn desk(s: &App) -> Result<Value, Error> {
    s.db.lock().unwrap().desk(true)
}
pub fn model_overview(s: &App) -> Result<Value, Error> {
    s.db.lock().unwrap().desk(false)
}
async fn overview(State(s): State<App>, h: HeaderMap) -> Result<Json<Value>, Error> {
    let u = user(&s, &h)?;
    let mut d = desk(&s)?;
    d["me"] = json!({"name":u.name,"role":u.role});
    Ok(Json(d))
}
async fn public(State(s): State<App>) -> Result<Json<Value>, Error> {
    Ok(Json(s.db.lock().unwrap().public()?))
}
async fn action(
    State(s): State<App>,
    h: HeaderMap,
    Json(v): Json<Value>,
) -> Result<Json<Value>, Error> {
    mutating(&s, &h)?;
    let u = user(&s, &h)?;
    let actor = if u.role == "admin" {
        Actor::Admin
    } else {
        Actor::Reviewer
    };
    let mut v = v;
    required(&v, "action", 50)?;
    v["_source"] = json!(format!("user:{}", u.name));
    Ok(Json(perform(&s, v, actor).await?))
}
async fn evidence(
    State(s): State<App>,
    h: HeaderMap,
    Path(id): Path<i64>,
) -> Result<Response, Error> {
    user(&s, &h)?;
    let (mime, data) = s.db.lock().unwrap().evidence(id)?;
    let disposition = if mime.starts_with("image/") {
        "inline"
    } else {
        "attachment; filename=\"test-record.txt\""
    };
    Ok((
        [
            (header::CONTENT_TYPE, mime.as_str()),
            (header::CONTENT_DISPOSITION, disposition),
        ],
        data,
    )
        .into_response())
}
async fn github(s: &App, path: &str) -> Result<Value, Error> {
    let mut q = s
        .client
        .get(format!("https://api.github.com/{path}"))
        .header("accept", "application/vnd.github+json");
    if let Some(t) = &s.github_token {
        q = q.bearer_auth(t);
    }
    let response = q
        .send()
        .await
        .map_err(|_| conflict("无法核实 GitHub 当前提交，已暂停"))?;
    if !response.status().is_success() {
        return Err(conflict("GitHub 未返回验证结果，已暂停"));
    }
    response
        .json()
        .await
        .map_err(|_| conflict("无法解析 GitHub 核对结果，已暂停"))
}
async fn verify(s: &App, snapshot: &Value) -> Result<(), Error> {
    let ep = format!("repos/{}/git/ref/heads/{}", s.repos[0], s.branches[0]);
    let cp = format!("repos/{}/git/ref/heads/{}", s.repos[1], s.branches[1]);
    let (a, b) = tokio::join!(github(s, &ep), github(s, &cp));
    if a?.pointer("/object/sha") != snapshot.get("engine_sha")
        || b?.pointer("/object/sha") != snapshot.get("chat_sha")
    {
        return Err(conflict("目标分支已更新，需重新验收"));
    }
    for row in snapshot["prs"].as_array().unwrap() {
        let i = if row["repo"] == "engine" { 0 } else { 1 };
        let live = github(
            s,
            &format!("repos/{}/pulls/{}", s.repos[i], integer(row, "number")?),
        )
        .await?;
        if live["state"] != "open"
            || live.pointer("/head/sha") != row.get("head")
            || live.pointer("/base/sha") != row.get("base")
            || live.pointer("/base/ref") != row.get("base_ref")
        {
            return Err(conflict("PR 已更新、关闭或目标分支有变化，需重新验收"));
        }
    }
    Ok(())
}
async fn sync_history(s: &App) -> Result<Value, Error> {
    let paths = s
        .repos
        .each_ref()
        .map(|r| format!("repos/{r}/releases?per_page=100"));
    let (a, b) = tokio::join!(github(s, &paths[0]), github(s, &paths[1]));
    let lists = [a?, b?];
    let mut by = std::collections::BTreeMap::<String, Value>::new();
    for (idx, list) in lists.iter().enumerate() {
        let list = list
            .as_array()
            .filter(|v| v.len() < 100)
            .ok_or_else(|| conflict("发行记录不完整，未覆盖旧记录"))?;
        for r in list {
            if r["draft"] != false {
                continue;
            }
            let Some(tag) = r["tag_name"].as_str() else {
                continue;
            };
            let Some(when) = r["published_at"]
                .as_str()
                .and_then(|x| chrono::DateTime::parse_from_rfc3339(x).ok())
            else {
                continue;
            };
            let Some(url) = r["html_url"].as_str().filter(|u| {
                u.starts_with(&format!(
                    "https://github.com/{}/releases/tag/",
                    s.repos[idx]
                ))
            }) else {
                continue;
            };
            let v=by.entry(tag.to_owned()).or_insert(json!({"version":tag,"published_at":when.to_rfc3339(),"engine_url":null,"chat_url":null,"engine_published_at":null,"chat_published_at":null}));
            if v["published_at"]
                .as_str()
                .and_then(|x| chrono::DateTime::parse_from_rfc3339(x).ok())
                .is_some_and(|x| x < when)
            {
                v["published_at"] = json!(when.to_rfc3339())
            }
            let (url_key, date_key) = if idx == 0 {
                ("engine_url", "engine_published_at")
            } else {
                ("chat_url", "chat_published_at")
            };
            v[url_key] = json!(url);
            v[date_key] = json!(when.to_rfc3339());
        }
    }
    let mut releases: Vec<_> = by.into_values().collect();
    releases
        .sort_by_key(|x| std::cmp::Reverse(x["published_at"].as_str().unwrap_or("").to_owned()));
    s.db.lock().unwrap().save_history(releases)
}
pub async fn perform(s: &App, v: Value, actor: Actor) -> Result<Value, Error> {
    let op = required(&v, "action", 50)?;
    if actor == Actor::Reviewer && !matches!(op, "add_item" | "change_item" | "upload_test_record")
    {
        return Err(Error(StatusCode::FORBIDDEN, "仅管理员可执行此操作".into()));
    }
    if op == "sync_history" {
        if actor != Actor::Admin {
            return Err(Error(
                StatusCode::FORBIDDEN,
                "仅管理员可同步发行记录".into(),
            ));
        }
        return sync_history(s).await;
    }
    if op == "approve_release" || op == "verify_release" {
        if actor != Actor::Admin {
            return Err(Error(StatusCode::FORBIDDEN, "仅管理员可审批或复核".into()));
        }
        let id = integer(&v, "release_id")?;
        let rev = integer(&v, "expected_revision")?;
        let snapshot =
            s.db.lock()
                .unwrap()
                .snapshot(id, rev, op == "verify_release")?;
        if let Err(e) = verify(s, &snapshot).await {
            s.db.lock().unwrap().pause(id, rev)?;
            return Err(e);
        }
        let mut db = s.db.lock().unwrap();
        if db.snapshot(id, rev, op == "verify_release")? != snapshot {
            return Err(conflict("证据已变化，请重新核对"));
        }
        return if op == "approve_release" {
            db.approve(id, rev)
        } else {
            Ok(json!({"ok":true}))
        };
    }
    s.db.lock().unwrap().apply(&v, actor, &s.repos, &s.branches)
}
async fn headers(req: axum::extract::Request, next: axum::middleware::Next) -> Response {
    let mut r = next.run(req).await;
    let h = r.headers_mut();
    h.insert("cache-control", "no-store".parse().unwrap());
    h.insert("x-content-type-options", "nosniff".parse().unwrap());
    h.insert("referrer-policy", "no-referrer".parse().unwrap());
    h.insert("content-security-policy","default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'".parse().unwrap());
    r
}
fn shell() -> Html<&'static str> {
    Html(include_str!("../web/index.html"))
}
async fn page() -> Html<&'static str> {
    shell()
}
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let bind = env::var("DESK_BIND")
        .unwrap_or_else(|_| "127.0.0.1:8080".into())
        .parse::<std::net::SocketAddr>()?;
    let origin = env::var("DESK_ORIGIN").unwrap_or_else(|_| format!("http://{bind}"));
    let secure = origin.starts_with("https://");
    if !secure
        && !origin.starts_with("http://127.0.0.1:")
        && !origin.starts_with("http://localhost:")
    {
        return Err("DESK_ORIGIN must be HTTPS outside localhost".into());
    }
    let password = env::var("DESK_ADMIN_PASSWORD")?;
    let mcp_token = env::var("DESK_MCP_TOKEN").ok().filter(|v| !v.is_empty());
    if password.trim() != password
        || password.len() > 512
        || password.len() < 16
        || mcp_token
            .as_ref()
            .is_some_and(|x| x.len() < 32 || equal(x, &password))
    {
        return Err("Use a unique admin password (16+) and a separate MCP bearer (32+)".into());
    }
    let db = env::var("DESK_DB").unwrap_or_else(|_| "data/desk.sqlite".into());
    if let Some(p) = std::path::Path::new(&db)
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
    {
        std::fs::create_dir_all(p)?
    }
    let repos = [
        env::var("DESK_ENGINE_REPO").unwrap_or_else(|_| "philfanzhou/OpenAgent".into()),
        env::var("DESK_CHAT_REPO").unwrap_or_else(|_| "philfanzhou/OpenAgent.Chat".into()),
    ];
    if repos[0].eq_ignore_ascii_case(&repos[1]) || repos.iter().any(|r| !store::repo_ok(r)) {
        return Err("Invalid configured GitHub repositories".into());
    }
    let db = Store::open(&db)?;
    access::init(&db)?;
    let app = App {
        db: Arc::new(Mutex::new(db)),
        password: Arc::new(Sha256::digest(password.as_bytes()).into()),
        session: Default::default(),
        login: Arc::new(Mutex::new((Instant::now(), 0))),
        mcp_token,
        origin,
        secure,
        repos,
        branches: ["dev".into(), "main".into()],
        client: reqwest::Client::builder()
            .user_agent(env!("CARGO_PKG_NAME"))
            .timeout(Duration::from_secs(8))
            .redirect(reqwest::redirect::Policy::none())
            .build()?,
        github_token: env::var("DESK_GITHUB_READ_TOKEN").ok(),
    };
    let r = Router::new()
        .route("/", get(page))
        .route("/releases", get(page))
        .route("/rules", get(page))
        .route("/users", get(page))
        .route("/api/access", get(access::list).post(access::manage))
        .route("/queue", get(page))
        .route("/evidence", get(page))
        .route(
            "/styles.css",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/css; charset=utf-8")],
                    include_str!("../web/styles.css"),
                )
            }),
        )
        .route(
            "/app.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
                    include_str!("../web/dist/app.js"),
                )
            }),
        )
        .route("/healthz", get(|| async { "ok" }))
        .route("/api/public", get(public))
        .route("/api/desk", get(overview))
        .route("/api/login", post(login))
        .route("/api/logout", post(logout))
        .route("/api/action", post(action))
        .route("/api/evidence/{id}", get(evidence))
        .route("/mcp", post(mcp::post))
        .layer(DefaultBodyLimit::max(12 * 1024 * 1024))
        .layer(axum::middleware::from_fn(headers))
        .with_state(app);
    let listener = tokio::net::TcpListener::bind(bind).await?;
    println!("Listening on {bind}");
    axum::serve(listener, r).await?;
    Ok(())
}
