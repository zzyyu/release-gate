use crate::{Actor, Error, bad, conflict};
use axum::http::StatusCode;
use base64::{Engine, engine::general_purpose::STANDARD};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

const NOT_FOUND: StatusCode = StatusCode::NOT_FOUND;
pub struct Store(pub(crate) Connection);
pub fn required<'a>(v: &'a Value, k: &str, max: usize) -> Result<&'a str, Error> {
    let a = v[k]
        .as_str()
        .ok_or_else(|| bad(&format!("缺少 {k}")))?
        .trim();
    if a.is_empty() || a.len() > max {
        return Err(bad(&format!("{k} 长度无效")));
    }
    Ok(a)
}
fn optional<'a>(v: &'a Value, k: &str, max: usize) -> Result<&'a str, Error> {
    if v[k].is_null() {
        return Ok("");
    }
    let a = v[k]
        .as_str()
        .ok_or_else(|| bad(&format!("{k} 必须为字符串")))?
        .trim();
    if a.len() > max {
        return Err(bad(&format!("{k} 过长")));
    }
    Ok(a)
}
pub fn integer(v: &Value, k: &str) -> Result<i64, Error> {
    v[k].as_i64()
        .filter(|i| *i > 0)
        .ok_or_else(|| bad(&format!("{k} 必须为正整数")))
}
pub fn sha(a: &str) -> bool {
    a.len() == 40
        && a.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
pub fn repo_ok(s: &str) -> bool {
    s.split('/').count() == 2
        && s.split('/').all(|p| {
            !p.is_empty()
                && p != "."
                && p != ".."
                && p.bytes()
                    .all(|x| x.is_ascii_alphanumeric() || b"-_.".contains(&x))
        })
}
fn lists(v: &Value, k: &str) -> Result<Vec<i64>, Error> {
    if v[k].is_null() {
        return Ok(vec![]);
    }
    let x = v[k].as_array().ok_or_else(|| bad("关联必须是编号列表"))?;
    if x.len() > 100 {
        return Err(bad("关联项过多"));
    }
    let mut out = vec![];
    for n in x {
        let n = n
            .as_i64()
            .filter(|n| *n > 0)
            .ok_or_else(|| bad("关联编号无效"))?;
        if !out.contains(&n) {
            out.push(n)
        }
    }
    Ok(out)
}
fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn bump(r: &mut Value) {
    r["revision"] = json!(r["revision"].as_i64().unwrap() + 1);
    r["approved_at"] = Value::Null;
    r["status"] = json!("draft");
}
fn arr<'a>(v: &'a Value, k: &str) -> &'a Vec<Value> {
    v[k].as_array().expect("database array")
}
fn get(d: &Value, id: i64) -> Result<&Value, Error> {
    arr(d, "releases")
        .iter()
        .find(|x| x["id"] == id)
        .ok_or(Error(NOT_FOUND, "版本不存在".into()))
}
fn get_mut(d: &mut Value, id: i64) -> Result<&mut Value, Error> {
    d["releases"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|x| x["id"] == id)
        .ok_or(Error(NOT_FOUND, "版本不存在".into()))
}
fn next(d: &mut Value) -> i64 {
    let i = d["next"].as_i64().unwrap();
    d["next"] = json!(i + 1);
    i
}
impl Store {
    pub fn open(p: &str) -> rusqlite::Result<Self> {
        let conn = Connection::open(p)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        conn.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS desk (id INTEGER PRIMARY KEY CHECK(id=1), doc TEXT NOT NULL); CREATE TABLE IF NOT EXISTS evidence (id INTEGER PRIMARY KEY, mime TEXT NOT NULL, data BLOB NOT NULL); PRAGMA user_version=1;")?;
        let doc = json!({"next":1,"releases":[],"rules":{"selection":"后端 dev，前端 main。按完整依赖链纳入。","review":"最小改动。对照改动前后，说明范围及回退。","test":"锁定提交，按批次联调；旧证据不得冒充当前结果。","release":"Issue 有同批处理 PR；管理员批准前核对分支、PR 与证据。"}});
        conn.execute("INSERT OR IGNORE INTO desk VALUES (1,?)", [doc.to_string()])?;
        Ok(Self(conn))
    }
    fn read(c: &Connection) -> Result<Value, Error> {
        let raw: String = c.query_row("SELECT doc FROM desk WHERE id=1", [], |r| r.get(0))?;
        serde_json::from_str(&raw)
            .map_err(|_| Error(StatusCode::INTERNAL_SERVER_ERROR, "数据库状态无效".into()))
    }
    fn write(c: &Connection, d: &Value) -> Result<(), Error> {
        c.execute("UPDATE desk SET doc=? WHERE id=1", [d.to_string()])?;
        Ok(())
    }
    pub fn desk(&self, private: bool) -> Result<Value, Error> {
        let mut d = Self::read(&self.0)?;
        d.as_object_mut().unwrap().remove("next");
        if !private {
            for r in d["releases"].as_array_mut().unwrap() {
                r.as_object_mut().unwrap().remove("approved_at");
                r.as_object_mut().unwrap().remove("records");
            }
        }
        Ok(d)
    }
    pub fn public(&self) -> Result<Value, Error> {
        let d = Self::read(&self.0)?;
        Ok(json!({"releases":d["published"].as_array().cloned().unwrap_or_default()}))
    }
    pub fn save_history(&mut self, releases: Vec<Value>) -> Result<Value, Error> {
        let t = self
            .0
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut d = Self::read(&t)?;
        let result = json!({"releases":releases});
        d["published"] = result["releases"].clone();
        Self::write(&t, &d)?;
        t.commit()?;
        Ok(result)
    }
    pub fn evidence(&self, id: i64) -> Result<(String, Vec<u8>), Error> {
        self.0
            .query_row("SELECT mime,data FROM evidence WHERE id=?", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?
            .ok_or(Error(NOT_FOUND, "证据不存在".into()))
    }
    pub fn pause(&mut self, id: i64, rev: i64) -> Result<(), Error> {
        let t = self.0.transaction()?;
        let mut d = Self::read(&t)?;
        let r = get_mut(&mut d, id)?;
        if r["revision"] == rev && !r["approved_at"].is_null() {
            bump(r);
            r["status"] = json!("paused");
            Self::write(&t, &d)?;
        }
        t.commit()?;
        Ok(())
    }
    pub fn approve(&mut self, id: i64, rev: i64) -> Result<Value, Error> {
        let t = self.0.transaction()?;
        let mut d = Self::read(&t)?;
        let r = get_mut(&mut d, id)?;
        if r["revision"] != rev {
            return Err(conflict("验收范围已变化"));
        }
        r["status"] = json!("approved");
        r["approved_at"] = json!(now());
        let result = r.clone();
        Self::write(&t, &d)?;
        t.commit()?;
        Ok(result)
    }
    pub fn snapshot(&self, id: i64, rev: i64, approved: bool) -> Result<Value, Error> {
        let d = Self::read(&self.0)?;
        let r = get(&d, id)?;
        if r["revision"] != rev {
            return Err(conflict("验收范围已变化"));
        }
        if approved && r["approved_at"].is_null() {
            return Err(conflict("暂无有效管理员批准"));
        }
        let test = arr(r, "records")
            .iter()
            .rev()
            .find(|t| t["scope"] == "batch" && t["revision"] == rev)
            .filter(|t| t["status"] == "pass")
            .ok_or_else(|| conflict("本批次缺少当前修订的通过记录"))?;
        let selected: Vec<_> = arr(r, "items")
            .iter()
            .filter(|x| x["lane"] == "included")
            .collect();
        if selected.is_empty() || !selected.iter().any(|x| x["kind"] == "pr") {
            return Err(conflict("本版至少需要一条选中的 PR"));
        }
        if arr(r, "items").iter().any(|x| x["lane"] == "pending") {
            return Err(conflict("仍有待处理项，先纳入或明确不纳入"));
        }
        let by: HashMap<i64, &Value> = selected
            .iter()
            .map(|x| (x["id"].as_i64().unwrap(), *x))
            .collect();
        for x in &selected {
            if x["kind"] == "issue" {
                let links = arr(x, "resolved_by");
                if links.is_empty()
                    || !links.iter().all(|n| {
                        by.get(&n.as_i64().unwrap())
                            .is_some_and(|p| p["kind"] == "pr")
                    })
                {
                    return Err(conflict("纳入的 Issue 缺少同批处理 PR"));
                }
            }
            if !arr(x, "depends_on").iter().all(|n| {
                by.get(&n.as_i64().unwrap())
                    .is_some_and(|p| p["kind"] == "pr")
            }) {
                return Err(conflict("纳入项缺少同批前置 PR"));
            }
            if x["kind"] == "pr"
                && !(x["head"].as_str().is_some_and(sha) && x["base"].as_str().is_some_and(sha))
            {
                return Err(conflict("纳入的 PR 缺少 head/base SHA"));
            }
        }
        let mut ordered = vec![];
        let mut seen = HashSet::new();
        let prs: Vec<_> = selected
            .iter()
            .copied()
            .filter(|v| v["kind"] == "pr")
            .collect();
        while ordered.len() < prs.len() {
            let prev = ordered.len();
            for x in &prs {
                let id = x["id"].as_i64().unwrap();
                if !seen.contains(&id)
                    && arr(x, "depends_on")
                        .iter()
                        .all(|n| seen.contains(&n.as_i64().unwrap()))
                {
                    seen.insert(id);
                    ordered.push(*x);
                }
            }
            if prev == ordered.len() {
                return Err(conflict("PR 依赖存在循环"));
            }
        }
        for (i, x) in ordered.iter().enumerate() {
            let baseline = if x["repo"] == "engine" {
                &test["engine_sha"]
            } else {
                &test["chat_sha"]
            };
            let deps = arr(x, "depends_on");
            if &x["base"] == baseline && x["base_ref"] == x["target_branch"] {
                continue;
            }
            if !ordered[..i].iter().any(|p| {
                deps.contains(&p["id"]) && p["repo"] == x["repo"] && p["head"] == x["base"]
            }) {
                return Err(conflict("PR 基线与当前批次或已选前置 PR 不一致"));
            }
        }
        Ok(
            json!({"record_id":test["id"],"engine_sha":test["engine_sha"],"chat_sha":test["chat_sha"],"prs":ordered}),
        )
    }
    pub fn apply(
        &mut self,
        v: &Value,
        actor: Actor,
        repos: &[String; 2],
        branches: &[String; 2],
    ) -> Result<Value, Error> {
        let op = required(v, "action", 50)?;
        let t = self
            .0
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut d = Self::read(&t)?;
        let source =
            v["_source"]
                .as_str()
                .unwrap_or(if actor == Actor::Mcp { "mcp" } else { "admin" });
        let result = match op {
            "create_release" => {
                let version = required(v, "version", 80)?;
                if semver::Version::parse(version.strip_prefix('v').unwrap_or(version)).is_err() {
                    return Err(bad("请输入有效版本号，例如 v0.2.0-rc.1"));
                }
                if arr(&d, "releases").iter().any(|x| {
                    x["version"].as_str().is_some_and(|a| {
                        a.trim_start_matches('v') == version.trim_start_matches('v')
                    })
                }) {
                    return Err(conflict("版本已存在"));
                }
                let id = next(&mut d);
                let r = json!({"source":source,"id":id,"version":version,"summary":optional(v,"summary",3000)?,"status":"draft","revision":1,"items":[],"records":[],"approved_at":null});
                d["releases"].as_array_mut().unwrap().push(r.clone());
                r
            }
            "add_item" | "change_item" => {
                let release_id = integer(v, "release_id")?;
                if op == "change_item"
                    && (actor == Actor::Mcp || v.get("expected_revision").is_some())
                    && get(&d, release_id)?["revision"] != integer(v, "expected_revision")?
                {
                    return Err(conflict("版本已更新，请刷新页面或重新读取变更"));
                }
                let mut patch;
                let v = if op == "change_item" && actor == Actor::Mcp {
                    let release = get(&d, release_id)?;
                    let item = integer(v, "item_id")?;
                    patch = arr(release, "items")
                        .iter()
                        .find(|x| x["id"] == item)
                        .cloned()
                        .ok_or_else(|| bad("条目不存在"))?;
                    patch
                        .as_object_mut()
                        .unwrap()
                        .extend(v.as_object().unwrap().clone());
                    &patch
                } else {
                    v
                };
                let id = if op == "add_item" {
                    next(&mut d)
                } else {
                    integer(v, "item_id")?
                };
                let r = get_mut(&mut d, release_id)?;
                let previous = arr(r, "items").iter().find(|x| x["id"] == id).cloned();
                let x = if op == "add_item" {
                    let url = required(v, "url", 360)?.trim_end_matches('/');
                    let p: Vec<_> = url
                        .strip_prefix("https://github.com/")
                        .ok_or_else(|| bad("仅接受 GitHub PR 或 Issue 链接"))?
                        .split('/')
                        .collect();
                    if p.len() != 4 {
                        return Err(bad("GitHub 链接格式无效"));
                    }
                    let repo = format!("{}/{}", p[0], p[1]);
                    let i = repos
                        .iter()
                        .position(|x| x.eq_ignore_ascii_case(&repo))
                        .ok_or_else(|| bad("不在工作台仓库范围内"))?;
                    let kind = match p[2] {
                        "pull" => "pr",
                        "issues" => "issue",
                        _ => return Err(bad("仅接受 PR 或 Issue")),
                    };
                    let number = p[3]
                        .parse::<i64>()
                        .ok()
                        .filter(|n| *n > 0 && n.to_string() == p[3])
                        .ok_or_else(|| bad("GitHub 编号无效"))?;
                    let role = if i == 0 { "engine" } else { "chat" };
                    if arr(r, "items")
                        .iter()
                        .any(|x| x["repo"] == role && x["kind"] == kind && x["number"] == number)
                    {
                        return Err(conflict("本版已登记该条目"));
                    }
                    json!({"id":id,"repo":role,"kind":kind,"number":number,"url":url,"title":required(v,"title",240)?,"target_branch":branches[i]})
                } else {
                    previous
                        .clone()
                        .ok_or(Error(NOT_FOUND, "条目不存在".into()))?
                };
                let mut x = x;
                let lane = required(v, "lane", 20)?;
                if !["included", "pending", "excluded"].contains(&lane) {
                    return Err(bad("版本状态无效"));
                }
                let depends = lists(v, "depends_on")?;
                let resolves = lists(v, "resolved_by")?;
                if !depends.iter().chain(&resolves).all(|n| {
                    *n != id
                        && arr(r, "items")
                            .iter()
                            .any(|p| p["id"] == *n && p["kind"] == "pr")
                }) {
                    return Err(bad("关联项必须是同版本的其他 PR"));
                }
                if x["kind"] == "pr" && !resolves.is_empty() {
                    return Err(bad("仅 Issue 设置处理 PR"));
                }
                let head = optional(v, "head", 40)?;
                let base = optional(v, "base", 40)?;
                if [&head, &base].iter().any(|z| !z.is_empty() && !sha(z)) {
                    return Err(bad("提交 SHA 应为完整 40 位小写值"));
                }
                let base_ref = optional(v, "base_ref", 120)?;
                if !base_ref.is_empty()
                    && !base_ref
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"/_.-".contains(&b))
                {
                    return Err(bad("PR 目标分支格式无效"));
                }
                let base_ref = if base_ref.is_empty() {
                    previous
                        .as_ref()
                        .and_then(|p| p["base_ref"].as_str())
                        .unwrap_or(x["target_branch"].as_str().unwrap())
                } else {
                    base_ref
                };
                x["base_ref"] = json!(base_ref);
                x["lane"] = json!(lane);
                x["summary"] = json!(optional(v, "summary", 3000)?);
                x["depends_on"] = json!(depends);
                x["resolved_by"] = json!(resolves);
                x["head"] = json!(head);
                x["base"] = json!(base);
                if previous.as_ref() == Some(&x) {
                    return Ok(x);
                }
                x["source"] = json!(source);
                let items = r["items"].as_array_mut().unwrap();
                if let Some(slot) = items.iter_mut().find(|p| p["id"] == id) {
                    *slot = x.clone()
                } else {
                    items.push(x.clone())
                }
                bump(r);
                x
            }
            "upload_test_record" => {
                let release_id = integer(v, "release_id")?;
                let rev = integer(v, "expected_revision")?;
                if get(&d, release_id)?["revision"] != rev {
                    return Err(conflict("候选已变更，请更新测试范围"));
                }
                let status = required(v, "status", 20)?;
                let scope = required(v, "scope", 10)?;
                if !["pass", "fail", "partial", "untested"].contains(&status)
                    || !["batch", "item"].contains(&scope)
                {
                    return Err(bad("测试状态或范围无效"));
                }
                let e = optional(v, "engine_sha", 40)?;
                let c = optional(v, "chat_sha", 40)?;
                if (!e.is_empty() && !sha(e))
                    || (!c.is_empty() && !sha(c))
                    || (scope == "batch" && status == "pass" && (!sha(e) || !sha(c)))
                {
                    return Err(bad("整批通过需要前后端完整基线 SHA"));
                }
                let id = next(&mut d);
                let mut files = vec![];
                if !v["attachments"].is_null() {
                    let attachments = v["attachments"]
                        .as_array()
                        .filter(|x| x.len() <= 8)
                        .ok_or_else(|| bad("单条报告最多 8 个附件"))?;
                    let mut total = 0;
                    for a in attachments {
                        let name = required(a, "name", 180)?;
                        if name.contains(['/', '\\', '\n', '\r']) {
                            return Err(bad("附件名无效"));
                        }
                        let bytes = STANDARD
                            .decode(required(a, "data_base64", 7_100_000)?)
                            .map_err(|_| bad("附件不是有效 Base64"))?;
                        total += bytes.len();
                        if bytes.len() > 5 * 1024 * 1024 || total > 8 * 1024 * 1024 {
                            return Err(bad("单个附件最多 5 MiB，合计最多 8 MiB"));
                        }
                        let mime =
                            if name.ends_with(".png") && bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
                                "image/png"
                            } else if (name.ends_with(".jpg") || name.ends_with(".jpeg"))
                                && bytes.starts_with(&[255, 216, 255])
                            {
                                "image/jpeg"
                            } else if (name.ends_with(".md")
                                || name.ends_with(".txt")
                                || name.ends_with(".log"))
                                && std::str::from_utf8(&bytes).is_ok()
                            {
                                "text/plain; charset=utf-8"
                            } else {
                                return Err(bad("附件仅支持 PNG、JPEG 与 UTF-8 文本"));
                            };
                        let aid = next(&mut d);
                        t.execute(
                            "INSERT INTO evidence(id,mime,data) VALUES (?,?,?)",
                            params![aid, mime, bytes],
                        )?;
                        files.push(json!({"id":aid,"name":name,"mime":mime}))
                    }
                }
                let label = required(v, "label", 240)?;
                let summary = required(v, "summary", 10000)?;
                let item_id = if v["item_id"].is_null() {
                    None
                } else {
                    let i = integer(v, "item_id")?;
                    if scope != "item"
                        || !arr(get(&d, release_id)?, "items")
                            .iter()
                            .any(|x| x["id"] == i)
                    {
                        return Err(bad("测试条目必须在本版本"));
                    }
                    Some(i)
                };
                let proof = json!({"id":id,"label":label,"status":status,"scope":scope,"summary":summary,"revision":rev,"engine_sha":e,"chat_sha":c,"attachments":files,"created_at":now(),"item_id":item_id,"submitted_by":source});
                let r = get_mut(&mut d, release_id)?;
                if scope == "batch" && !r["approved_at"].is_null() {
                    r["status"] = json!("paused");
                    r["approved_at"] = Value::Null;
                }
                r["records"].as_array_mut().unwrap().push(proof.clone());
                proof
            }
            "set_rules" => {
                if actor != Actor::Admin {
                    return Err(Error(StatusCode::FORBIDDEN, "仅管理员可维护规则".into()));
                }
                let mut o = serde_json::Map::new();
                for k in ["selection", "review", "test", "release"] {
                    o.insert(k.into(), json!(required(v, k, 8000)?));
                }
                let o = Value::Object(o);
                if d["rules"] != o {
                    d["rules"] = o.clone();
                    for r in d["releases"].as_array_mut().unwrap() {
                        bump(r);
                    }
                }
                o
            }
            _ => return Err(bad("不支持该操作")),
        };
        Self::write(&t, &d)?;
        t.commit()?;
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const ENGINE: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const CHAT: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    const PR1: &str = "cccccccccccccccccccccccccccccccccccccccc";
    const PR2: &str = "dddddddddddddddddddddddddddddddddddddddd";

    #[test]
    fn requires_stack_and_fresh_batch_then_invalidates_approval() {
        let mut s = Store::open(":memory:").unwrap();
        let repos = ["o/engine".into(), "o/chat".into()];
        let branches = ["dev".into(), "main".into()];
        let mut act = |v| s.apply(&v, Actor::Admin, &repos, &branches).unwrap();
        let r = act(json!({"action":"create_release","version":"v1.0.0-rc.1"}));
        let id = r["id"].as_i64().unwrap();
        let p1 = act(
            json!({"action":"add_item","release_id":id,"url":"https://github.com/o/chat/pull/4","title":"Base","head":PR1,"base":CHAT,"lane":"included"}),
        );
        let p2 = act(
            json!({"action":"add_item","release_id":id,"url":"https://github.com/o/chat/pull/9","title":"Stack head","head":PR2,"base":PR1,"base_ref":"stack-4","depends_on":[p1["id"]],"lane":"included"}),
        );
        let issue = act(
            json!({"action":"add_item","release_id":id,"url":"https://github.com/o/engine/issues/332","title":"Issue resolution","resolved_by":[p2["id"]],"lane":"included"}),
        );
        assert!(s.snapshot(id, 4, false).is_err());
        let v = json!({"action":"upload_test_record","scope":"batch","status":"pass","summary":"fixture proof","label":"fixtures","release_id":id,"expected_revision":4,"engine_sha":ENGINE,"chat_sha":CHAT});
        assert!(s.apply(&v, Actor::Mcp, &repos, &branches).is_ok());
        let proof = s.snapshot(id, 4, false).unwrap();
        assert_eq!(proof["prs"][0]["id"], p1["id"]);
        assert_eq!(proof["prs"][1]["id"], p2["id"]);
        assert!(s.snapshot(id, 4, true).is_err());
        s.approve(id, 4).unwrap();
        assert!(s.snapshot(id, 4, true).is_ok());
        s.apply(&json!({"action":"change_item","release_id":id,"item_id":issue["id"],"lane":"pending","resolved_by":[p2["id"]]}),Actor::Admin,&repos,&branches).unwrap();
        assert!(s.snapshot(id, 4, true).is_err());
        assert!(s.snapshot(id, 5, false).is_err());
        assert!(s.apply(&v, Actor::Mcp, &repos, &branches).is_err());
    }

    #[test]
    fn published_history_does_not_expose_candidates() {
        let mut s = Store::open(":memory:").unwrap();
        s.apply(
            &json!({"action":"create_release","version":"v2.0.0-rc.1"}),
            Actor::Admin,
            &["o/engine".into(), "o/chat".into()],
            &["dev".into(), "main".into()],
        )
        .unwrap();
        s.save_history(vec![json!({"version":"v1.2.3","published_at":"2026-12-11T00:00:00Z","engine_url":"https://github.com/o/engine/releases/tag/v1.2.3","chat_url":null})]).unwrap();
        let p = s.public().unwrap();
        assert_eq!(p["releases"].as_array().unwrap().len(), 1);
        assert_eq!(p["releases"][0]["version"], "v1.2.3");
    }
}
