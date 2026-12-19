# ReleaseGate MCP 接入

初始化响应中的 `serverInfo.name` 为 `release-gate`。新签发的 Key 以 `releasegate_` 开头，已签发且未撤销的 Key 继续有效。

端点：`POST /mcp`，Streamable HTTP（单次 JSON 响应，无会话或 SSE）。不需要给模型管理员账户，浏览器登录 Cookie 不能用于 MCP。模型客户端必须从自己的密钥库把独立的 MCP 令牌传入 `Authorization: Bearer …`。在远程部署时必须使用 HTTPS；不要把令牌放在 URL、提交记录、截图或模型消息里。浏览器发来的 `Origin` 只在与服务配置匹配时允许；原生 MCP 客户端通常不发送该头。

## 管理员签发

用管理员账号打开 `/users`，点击「生成 MCP Key」，填写可识别的 Agent 名称。所有新 Key 可读全平台评审数据，包括测试正文。按需勾选写入和下载，权限适用于所有版本。将一次性显示的 Key 存进客户端密钥库。服务端只保存摘要。丢失时生成新 Key，在客户端切换后撤销旧 Key。撤销从下次请求生效。

旧环境变量 `DESK_MCP_TOKEN` 仅保留原有的 get_workbench、create_release、add_release_pr、add_release_issue 和 upload_test_record。新 Key 不依赖这个变量。下表适用于页面签发的 Key，tools/list 和实际调用使用相同权限。

| 权限 | 工具 | 用途 |
| --- | --- | --- |
| 读取 | `get_context` | 获取两个仓库、目标分支与评审规则 |
| 读取 | `get_workbench` | 获取规则和版本候选全量快照，省略测试记录 |
| 读取 | `list_releases` | 获取版本 ID、修订号、状态和条目、报告数量 |
| 读取 | `list_changes` | 按 release_id 获取 PR、Issue、关联和提交信息，可选 kind、lane |
| 读取 | `list_test_records` | 按 release_id 读取测试结论、基线、来源与附件 ID，可选 item_id |
| 读取 | `get_release_history` | 已同步的 GitHub 发布记录 |
| 写入 | `create_release` | 创建版本草稿 |
| 写入 | `add_release_pr` / `add_release_issue` | 按链接登记变更，依赖和解决关系填本版本条目 ID |
| 写入 | `update_release_item` | 传 release_id、item_id、expected_revision 和变更字段，省略的字段保留原值。可更新归属、评审意见、依赖和提交 |
| 写入 | `upload_test_record` | 上传实测记录及附件。PNG、JPEG、UTF-8 的 md/txt/log 支持标准 Base64，最多 8 个，单个 5 MiB，合计 8 MiB |
| 下载 | `download_attachment` | 用 attachment_id 读取附件。offset 从 0 开始，每次至多 48 KiB，逐块解码 data_base64 后按顺序拼接至 size 字节 |

分页列表和发布历史返回 `result.structuredContent.data`，包含 rows、total 和 next_offset。limit 默认 25，最大 100。传回 next_offset 作为下一次 offset，值为 null 时结束。附件的 offset 以原始字节计。

不能替代管理员审批、改规则，不能创建/更改/合并远程 PR 或 Issue，也不能执行命令、对任意 URL 发请求或发布版本。截图和报告只应使用经过授权的测试数据。

## 客户端配置

选择 Streamable HTTP transport，将地址设为 `https://<your-host>/mcp`，把独立令牌放在客户端的请求头密钥配置中。客户端初始化完成后通过 `tools/list` 获取准确的参数定义。以下用于本地验证，设 `DESK_MCP_URL`（例如 `http://127.0.0.1:8080/mcp`）和客户端密钥 `DESK_AGENT_KEY`：

```sh
curl -fsS "$DESK_MCP_URL" \
  -H "Authorization: Bearer $DESK_AGENT_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  --data '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}}'
```

根据初始化返回的版本，在后续请求里带 `MCP-Protocol-Version`。例如按标准握手先发送 `notifications/initialized`（无 `id`），再列工具：

```sh
curl -fsS "$DESK_MCP_URL" \
  -H "Authorization: Bearer $DESK_AGENT_KEY" \
  -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2025-11-25' \
  --data '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'
```

调用示例：

```json
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"create_release","arguments":{"version":"v0.2.0-rc.1","summary":"前后端 RC 草稿"}}}
```

建议顺序：先读取规则和版本 → 加入候选 → 重新读取最新修订号 → 在云端实际测试 → 上传测试记录 → 由管理员在页面上复核。已过期的测试不能作为发版依据。


## 自动化回写示例

1. 读取 get_context 和 list_releases。按版本号找到目标草稿，缺失时才创建。按仓库、类型和编号与 list_changes 对照，避免重复录入。
2. 先登记 PR，再用返回的条目 ID 关联 Issue。变更内容后重新获取 revision。碰到修订冲突时重新比较变更。
3. 在对应提交执行测试。下方是调用参数示例，具体编号、修订号和结论均替换成实测值。报告上传超时后先查 list_test_records 再决定是否重试，避免重复记录。

```json
{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"upload_test_record","arguments":{"release_id":1,"expected_revision":3,"scope":"item","item_id":2,"status":"partial","label":"附件回归","summary":"仅验证了文本下载，图片待测。","attachments":[{"name":"notes.txt","data_base64":"Zml4dHVyZQo="}]}}}
```

4. 按 release_id 重新读取报告，用 revision 对照当前版本。需要原件时调用 download_attachment。整批通过须同时给出 engine_sha 和 chat_sha。候选变化后不得把旧结果直接改成新修订号，需重新测试。
