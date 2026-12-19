use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde_json::{Map, Value, json};

use crate::{
    Actor, App, Error,
    access::{Grant, grant},
    model_overview, perform,
};

const VERSION: &str = "2025-11-25";
const SUPPORTED: &[&str] = &[VERSION, "2025-06-18", "2025-03-26"];

fn protocol_error(id: Value, code: i32, message: &str) -> Response {
    Json(json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})).into_response()
}

fn tool_result(value: Result<Value, Error>) -> Value {
    match value {
        Ok(data) => json!({
            "content":[{"type":"text","text":data.to_string()}],
            "structuredContent":{"data":data},
            "isError":false
        }),
        Err(Error(_, message)) => {
            json!({"content":[{"type":"text","text":message}],"isError":true})
        }
    }
}

fn schema(required: &[&str], properties: Value) -> Value {
    json!({"type":"object","required":required,"properties":properties,"additionalProperties":false})
}

fn descriptors() -> Value {
    let item = |pr: bool| {
        schema(
            &["release_id", "url", "title"],
            json!({
                "release_id":{"type":"integer","minimum":1},
                "url":{"type":"string","description":if pr { "GitHub pull request HTTPS URL" } else { "GitHub issue HTTPS URL" }},
                "title":{"type":"string","description":"Brief original title written by the reviewer; do not paste GitHub descriptions."},
                "summary":{"type":"string"},
                "lane":{"enum":["included","pending","excluded"],"default":"pending"},
                "depends_on":{"type":"array","items":{"type":"integer","minimum":1},"description":"IDs of prerequisite items in this release."},
                "resolved_by":{"type":"array","items":{"type":"integer","minimum":1},"description":"IDs of PRs in this release that resolve the Issue."},
                "head":{"type":"string","description":"PR head commit SHA, if verified."},
                "base":{"type":"string","description":"PR base commit SHA, if verified."},
                "base_ref":{"type":"string","description":"Actual PR base branch, which can differ from the target for stacked changes."}
            }),
        )
    };
    let id = json!({"type":"integer","minimum":1});
    let page = json!({"type":"integer","minimum":0});
    let mut patch = item(true)["properties"].take();
    let fields = patch.as_object_mut().unwrap();
    fields.remove("url");
    fields.remove("title");
    fields.insert("expected_revision".into(), id.clone());
    fields.insert("item_id".into(), id.clone());
    json!([
        {"name":"get_context","description":"Read configured GitHub repositories, target branches and review rules before collecting data.","inputSchema":schema(&[],json!({}))},
        {"name":"list_releases","description":"Page through versions, status, revision and counts. offset starts at 0. limit defaults to 25, max 100.","inputSchema":schema(&[],json!({"offset":page,"limit":id}))},
        {"name":"list_changes","description":"Read PRs and Issues including IDs, SHA, branches, dependencies and summaries. Optional kind and lane filters. Follow next_offset.","inputSchema":schema(&["release_id"],json!({"release_id":id,"offset":page,"limit":id,"kind":{"enum":["pr","issue"]},"lane":{"enum":["pending","included","excluded"]}}))},
        {"name":"list_test_records","description":"Read test reports including revision, result, source and attachment IDs. Follow next_offset.","inputSchema":schema(&["release_id"],json!({"release_id":id,"item_id":id,"offset":page,"limit":id}))},
        {"name":"get_release_history","description":"Read synchronized published releases.","inputSchema":schema(&[],json!({"offset":page,"limit":id}))},
        {"name":"download_attachment","description":"Download evidence by attachment_id from list_test_records. Base64 chunk, offset in bytes. Repeat with next_offset until null, decode chunks separately.","inputSchema":schema(&["attachment_id"],json!({"attachment_id":id,"offset":page}))},
        {"name":"update_release_item","description":"Patch an existing PR or Issue. Unspecified fields are retained. Changes invalidate previous acceptance. Refresh revision before testing.","inputSchema":schema(&["release_id","item_id","expected_revision"],patch)},
        {"name":"get_workbench","description":"Read draft release metadata, candidate items and current review rules.","inputSchema":schema(&[],json!({}))},
        {"name":"create_release","description":"Create a draft version in the workbench only, not a GitHub release.","inputSchema":schema(&["version"],json!({"version":{"type":"string","description":"Release version, e.g. v0.2.0-rc.1"},"summary":{"type":"string"}}))},
        {"name":"add_release_pr","description":"Track a GitHub PR in a draft release. Does not create, modify, or merge GitHub PRs.","inputSchema":item(true)},
        {"name":"add_release_issue","description":"Track a GitHub Issue in a draft release. Does not open or modify GitHub Issues.","inputSchema":item(false)},
        {"name":"upload_test_record","description":"Upload actual test evidence for an exact release revision. Never invent test results. Use item scope unless the entire batch was tested.","inputSchema":schema(&["release_id","label","status","scope","summary","expected_revision"],json!({
            "release_id":{"type":"integer","minimum":1},"label":{"type":"string"},
            "status":{"enum":["pass","fail","partial","untested"]},"scope":{"enum":["batch","item"]},
            "summary":{"type":"string"},"expected_revision":{"type":"integer","minimum":1},
            "item_id":{"type":"integer","minimum":1,"description":"Optional work item ID for item-scoped results."},
            "engine_sha":{"type":"string","description":"Tested back-end target SHA."},
            "chat_sha":{"type":"string","description":"Tested front-end target SHA."},
            "attachments":{"type":"array","items":{"type":"object","required":["name","data_base64"],"additionalProperties":false,"properties":{"name":{"type":"string"},"data_base64":{"type":"string","description":"Base64 file contents, without a data URL prefix."}}}}
        }))}
    ])
}

fn github_kind(url: &str) -> Option<&str> {
    let mut parts = url
        .trim_end_matches('/')
        .strip_prefix("https://github.com/")?
        .split('/');
    let owner = parts.next()?;
    let repo = parts.next()?;
    let kind = parts.next()?;
    let number = parts.next()?;
    let ident = |s: &str| {
        !s.is_empty()
            && s != "."
            && s != ".."
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
    };
    if !ident(owner)
        || !ident(repo)
        || !matches!(kind, "pull" | "issues")
        || !number.bytes().all(|b| b.is_ascii_digit())
        || number.parse::<u64>().ok()? == 0
        || parts.next().is_some()
    {
        return None;
    }
    Some(kind)
}

fn matches_object(object: &Map<String, Value>, definition: &Value) -> bool {
    let properties = definition["properties"]
        .as_object()
        .expect("object schema properties");
    let required = definition["required"]
        .as_array()
        .expect("object schema required fields");
    object
        .iter()
        .all(|(k, v)| properties.get(k).is_some_and(|d| matches_schema(v, d)))
        && required
            .iter()
            .all(|k| object.contains_key(k.as_str().expect("property name")))
}

fn matches_schema(value: &Value, definition: &Value) -> bool {
    if let Some(choices) = definition["enum"].as_array() {
        return choices.contains(value);
    }
    match definition["type"].as_str() {
        Some("string") => value.is_string(),
        Some("integer") => value
            .as_i64()
            .is_some_and(|n| n >= definition["minimum"].as_i64().unwrap_or(i64::MIN)),
        Some("array") => value.as_array().is_some_and(|values| {
            values
                .iter()
                .all(|v| matches_schema(v, &definition["items"]))
        }),
        Some("object") => value
            .as_object()
            .is_some_and(|object| matches_object(object, definition)),
        _ => false,
    }
}

fn remap_tool(name: &str, args: &mut Map<String, Value>) -> Result<Option<Value>, Error> {
    let tools = descriptors();
    let tool = tools
        .as_array()
        .and_then(|ts| ts.iter().find(|t| t["name"].as_str() == Some(name)))
        .ok_or_else(|| Error(StatusCode::BAD_REQUEST, "Unknown tool".to_string()))?;
    if !matches_object(args, &tool["inputSchema"]) {
        return Err(Error(
            StatusCode::BAD_REQUEST,
            "Unexpected, missing or invalid tool arguments".to_string(),
        ));
    }
    let operation = match name {
        "get_workbench"
        | "get_context"
        | "list_releases"
        | "list_changes"
        | "list_test_records"
        | "get_release_history"
        | "download_attachment" => return Ok(None),
        "update_release_item" => "change_item",
        "create_release" | "upload_test_record" => name,
        "add_release_pr" | "add_release_issue" => {
            let want = if name == "add_release_pr" {
                "pull"
            } else {
                "issues"
            };
            if args
                .get("url")
                .and_then(Value::as_str)
                .and_then(github_kind)
                != Some(want)
            {
                return Err(Error(
                    StatusCode::BAD_REQUEST,
                    "GitHub URL must match the tool's PR/Issue type".to_string(),
                ));
            }
            args.entry("lane".to_string())
                .or_insert_with(|| json!("pending"));
            "add_item"
        }
        _ => return Err(Error(StatusCode::BAD_REQUEST, "Unknown tool".to_string())),
    };
    args.insert("action".to_string(), json!(operation));
    Ok(Some(Value::Object(std::mem::take(args))))
}

fn allowed(g: &Grant, name: &str) -> bool {
    match name {
        "get_workbench" => true,
        "create_release" | "add_release_pr" | "add_release_issue" | "upload_test_record" => g.write,
        "update_release_item" => !g.legacy && g.write,
        "list_changes"
        | "list_test_records"
        | "get_context"
        | "list_releases"
        | "get_release_history" => !g.legacy,
        "download_attachment" => g.download,
        _ => false,
    }
}
fn read_tool(app: &App, name: &str, args: &Value) -> Result<Value, Error> {
    use crate::{bad, integer};
    use base64::{Engine, engine::general_purpose::STANDARD};
    let offset = args["offset"].as_u64().unwrap_or(0) as usize;
    if name == "get_workbench" {
        return model_overview(app);
    }
    if name == "download_attachment" {
        let (mime, data) = app
            .db
            .lock()
            .unwrap()
            .evidence(integer(args, "attachment_id")?)?;
        if offset > data.len() {
            return Err(bad("附件偏移超出范围"));
        }
        let end = (offset + 48 * 1024).min(data.len());
        return Ok(
            json!({"mime":mime,"size":data.len(),"offset":offset,"next_offset":(end<data.len()).then_some(end),"data_base64":STANDARD.encode(&data[offset..end])}),
        );
    }
    let limit = args["limit"].as_u64().unwrap_or(25).min(100) as usize;
    let mut d = crate::desk(app)?;
    let mut revision = Value::Null;
    let mut rows = match name {
        "get_context" => {
            return Ok(
                json!({"rules":d["rules"],"engine":{"repo":app.repos[0],"branch":app.branches[0]},"chat":{"repo":app.repos[1],"branch":app.branches[1]}}),
            );
        }
        "list_releases" => {
            let mut releases = std::mem::take(d["releases"].as_array_mut().unwrap());
            for r in &mut releases {
                for k in ["records", "items"] {
                    let items = r.as_object_mut().unwrap().remove(k).unwrap_or_default();
                    r[format!("{k}_count")] = json!(items.as_array().map_or(0, Vec::len));
                }
            }
            releases
        }
        "get_release_history" => d["published"]
            .as_array_mut()
            .map(std::mem::take)
            .unwrap_or_default(),
        "list_changes" | "list_test_records" => {
            let r = d["releases"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .find(|r| r["id"] == args["release_id"])
                .ok_or_else(|| bad("找不到版本"))?;
            revision = r["revision"].clone();
            let field = if name == "list_changes" {
                "items"
            } else {
                "records"
            };
            let mut rows = std::mem::take(r[field].as_array_mut().unwrap());
            rows.retain(|x| {
                ["kind", "lane", "item_id"]
                    .iter()
                    .all(|k| args[*k].is_null() || args[*k] == x[*k])
            });
            rows
        }
        _ => return Err(bad("未知工具")),
    };
    let total = rows.len();
    let end = offset.saturating_add(limit).min(total);
    let data = rows.drain(offset.min(total)..end).collect::<Vec<_>>();
    Ok(
        json!({"revision":revision,"total":total,"next_offset":(end<total).then_some(end),"rows":data}),
    )
}

pub async fn post(
    State(app): State<App>,
    headers: HeaderMap,
    incoming: Result<Json<Value>, JsonRejection>,
) -> Response {
    if headers
        .get(header::ORIGIN)
        .is_some_and(|v| v.to_str().ok() != Some(app.origin.as_str()))
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Ok(grant) = grant(&app, &headers) else {
        return (
            StatusCode::UNAUTHORIZED,
            [(header::WWW_AUTHENTICATE, "Bearer")],
        )
            .into_response();
    };
    if headers
        .get("mcp-protocol-version")
        .is_some_and(|v| !v.to_str().is_ok_and(|v| SUPPORTED.contains(&v)))
    {
        return (StatusCode::BAD_REQUEST, "Unsupported MCP protocol version").into_response();
    }
    let mut request = match incoming {
        Ok(Json(value)) => value,
        Err(error) if error.status() == StatusCode::BAD_REQUEST => {
            return protocol_error(Value::Null, -32700, "Parse error");
        }
        Err(error) => return error.into_response(),
    };
    let id = request.get("id").cloned().unwrap_or(Value::Null);
    let is_request = request.get("id").is_some();
    let Some(method) = request["method"].as_str() else {
        return protocol_error(Value::Null, -32600, "Invalid Request");
    };
    if request["jsonrpc"] != "2.0"
        || (is_request && !id.is_string() && !id.is_i64() && !id.is_u64())
    {
        return protocol_error(Value::Null, -32600, "Invalid Request");
    }
    // Notifications may not cause state changes. Clients need a correlated reply to a write.
    if !is_request {
        return StatusCode::ACCEPTED.into_response();
    }
    let method = method.to_owned();
    let params = std::mem::take(&mut request["params"]);
    let result = match method.as_str() {
        "initialize" => {
            let Some(requested) = params["protocolVersion"].as_str() else {
                return protocol_error(id, -32602, "protocolVersion is required");
            };
            let version = if SUPPORTED.contains(&requested) {
                requested
            } else {
                VERSION
            };
            json!({"protocolVersion":version,"capabilities":{"tools":{"listChanged":false}},
                "serverInfo":{"name":env!("CARGO_PKG_NAME"),"version":env!("CARGO_PKG_VERSION")},
                "instructions":"Use the latest workbench rules and release revision. Report actual test evidence only. Administrator approval and GitHub writes are unavailable."})
        }
        "ping" => json!({}),
        "tools/list" => {
            let mut tools = descriptors();
            tools
                .as_array_mut()
                .unwrap()
                .retain(|t| allowed(&grant, t["name"].as_str().unwrap()));
            json!({"tools":tools})
        }
        "tools/call" => {
            let Value::Object(mut params) = params else {
                return protocol_error(id, -32602, "Tool parameters must be an object");
            };
            let Some(name) = params
                .remove("name")
                .and_then(|n| n.as_str().map(str::to_owned))
            else {
                return protocol_error(id, -32602, "Tool name is required");
            };
            let args = match params.remove("arguments") {
                None => Map::new(),
                Some(Value::Object(value)) => value,
                _ => return protocol_error(id, -32602, "Tool arguments must be an object"),
            };
            if !allowed(&grant, &name) {
                return protocol_error(id, -32602, "Tool unavailable for this key");
            }
            let mut args = args;
            let response = match remap_tool(&name, &mut args) {
                Err(e) => return protocol_error(id, -32602, &e.1),
                Ok(None) => read_tool(&app, &name, &Value::Object(args)),
                Ok(Some(mut payload)) => {
                    payload["_source"] = json!(grant.source);
                    perform(&app, payload, Actor::Mcp).await
                }
            };
            tool_result(response)
        }
        _ => return protocol_error(id, -32601, "Method not found"),
    };
    Json(json!({"jsonrpc":"2.0","id":id,"result":result})).into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    fn remap_tool(name: &str, mut args: Map<String, Value>) -> Result<Option<Value>, Error> {
        super::remap_tool(name, &mut args)
    }

    #[test]
    fn always_deny_privileged_or_unlisted_model_actions() {
        for name in [
            "approve_release",
            "set_rules",
            "change_item",
            "add_item",
            "run_shell",
        ] {
            assert!(remap_tool(name, Map::new()).is_err());
        }
        let mut args = json!({"version":"v0.2.0-rc.1","action":"approve_release"})
            .as_object()
            .unwrap()
            .clone();
        assert!(remap_tool("create_release", args.clone()).is_err());
        args.remove("action");
        assert_eq!(
            remap_tool("create_release", args).ok().flatten().unwrap()["action"],
            "create_release"
        );
    }

    #[test]
    fn test_record_enforces_revision_types_and_attachment_shape() {
        let input = json!({
            "release_id":1,"label":"附件检查","status":"pass","scope":"item",
            "summary":"比对上传与下载","item_id":2,"expected_revision":3,"attachments":[{"name":"report.md","data_base64":"b2s="}]
        });
        let args = input.as_object().unwrap().clone();
        assert!(remap_tool("upload_test_record", args.clone()).is_ok());
        let mut no_revision = args.clone();
        no_revision.remove("expected_revision");
        assert!(remap_tool("upload_test_record", no_revision).is_err());
        let mut needs_number = args.clone();
        needs_number.insert("expected_revision".to_string(), json!("3"));
        assert!(remap_tool("upload_test_record", needs_number).is_err());
        let mut remote = args;
        remote.insert(
            "attachments".to_string(),
            json!([{"name":"report.md","url":"https://example.org/log"}]),
        );
        assert!(remap_tool("upload_test_record", remote).is_err());
    }

    #[test]
    fn pr_issue_tools_cannot_swap_or_redirect_kind() {
        fn args(url: &str) -> Map<String, Value> {
            json!({"url":url,"release_id":1,"title":"示例"})
                .as_object()
                .unwrap()
                .clone()
        }
        assert!(
            remap_tool(
                "add_release_pr",
                args("https://github.com/example/project/issues/1")
            )
            .is_err()
        );
        assert!(
            remap_tool(
                "add_release_issue",
                args("https://github.com/example/project/pull/1")
            )
            .is_err()
        );
        assert!(
            remap_tool(
                "add_release_pr",
                args("https://github.com@example.org/example/project/pull/1")
            )
            .is_err()
        );
        assert!(
            remap_tool(
                "add_release_pr",
                args("https://github.com/example/project/pull/1?k=v")
            )
            .is_err()
        );
        let result = remap_tool(
            "add_release_pr",
            args("https://github.com/example/project/pull/1"),
        )
        .ok()
        .flatten()
        .unwrap();
        assert_eq!(result["lane"], "pending");
        assert_eq!(result["action"], "add_item");
    }
}
