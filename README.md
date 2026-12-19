# ReleaseGate · 发版评审工作台

ReleaseGate 将前后端两个 GitHub 仓库的 PR、Issue 和测试证据归入同一待发版本。Agent 通过 MCP 录入变更和测试结果，管理员在网页核对后批准发版。工作台不会向产品仓库写入。

默认评审 OpenAgent（后端 `dev`）和 OpenAgent.Chat（前端 `main`）。可通过环境变量更换仓库。

## 本地运行

构建需要 Node.js 22.12+、Rust stable、C 编译器（编译 SQLite）。生产运行仍只需要 Rust 二进制：前端构建产物嵌入其中，不需要 Node 进程。bash / zsh：

```sh
git clone https://github.com/zzyyu/release-gate.git
cd release-gate
npm ci
npm run build
export DESK_ADMIN_PASSWORD="$(openssl rand -hex 24)"
# 管理员登录后在「用户管理」签发 MCP Key，无需额外环境变量。
# 首次运行时创建 data/desk.sqlite
cargo run --locked
```

在 `http://127.0.0.1:8080` 打开工作台。初始用户名为 `admin`，密码取当前进程的 `DESK_ADMIN_PASSWORD`。请将密码保存在密钥管理器中，重启时复用。更换该变量并重启即可重置初始密码，公共访问只能读取 /releases 的发布历史。密码没有默认值。用于网络部署时，在 HTTPS 反向代理之后运行，配置 `DESK_ORIGIN=https://你的域名`，并把 SQLite 所在目录做成持久卷。默认仅监听本机；不要直接暴露 Rust HTTP 端口。部署必须只运行一个进程实例；管理员登录会话保存在进程内。

已有部署升级时，启动命令中的可执行文件名改为 `release-gate`。继续使用原来的 `DESK_*` 配置、SQLite 数据卷和 MCP Key，无需迁移数据。

| 环境变量 | 用途 |
| --- | --- |
| `DESK_ADMIN_PASSWORD` | 必填，至少 16 个字符，建议随机生成 |
| `DESK_MCP_TOKEN` | 可选，仅兼容旧版五个工具。新接入请在网页签发 Key |
| `DESK_DB` / `DESK_BIND` / `DESK_ORIGIN` | SQLite 位置、监听地址、浏览器来源 |
| `DESK_ENGINE_REPO` / `DESK_CHAT_REPO` | 允许登记的两个 `owner/repo` |
| `DESK_GITHUB_READ_TOKEN` | 可选，只读 GitHub token；用于核对目标、PR 及 Releases |

## 用户与 Agent

登录后进入 [用户管理](http://127.0.0.1:8080/users)。初始账号始终可用。管理员能创建评审员或其他管理员、停用和重新启用其他账号、重置其他账号的密码。重置密码或停用会使该用户之前的会话失效。评审员能查看全部私有评审和证据、登记或修改变更、上传测试记录。创建版本、审批、复核、同步发布历史和维护规则由网页管理员执行；可写 MCP Key 也可建草稿。

每个 Agent 单独生成 Key。页面仅显示一次完整值，列表展示编号、名称、权限、签发人和最近调用时间。Key 独立于签发人账号，停用用户时请另行撤销需要停用的 Key。账号和 Key 摘要随 SQLite 持久化。旧版环境令牌仍有效时会在管理页提示，迁移完成后可移除并重启。

Agent 在外部执行仓库采集和实际测试，通过 [MCP 工具](docs/mcp.md) 写入工作台。平台本身不调度 Agent。版本、条目与报告显示写入来源。条目展示最近一次修改者。历史数据没有来源时保留原记录。

## 操作

1. 管理员登录，建草稿版本。按链接追加 PR 或 Issue，标为纳入、待处理或不纳入。
2. 纳入 Issue 关联本批至少一个处理 PR；叠加 PR 填实际 base 分支、base/head SHA 和前置 PR。同一版本前后端可以有一栏为空，整批验收仍须锁定两边基线。
3. 仅在实际测试后上传记录。保存结果、版本修订、前后端基线和截图或 Markdown/文本。附件可供登录用户与授予下载权限的 Key 读取（PNG/JPEG 文本，单个 ≤ 5 MiB，合计 ≤ 8 MiB）。整批通过是测试人员的声明，工作台不会替它运行测试或签名认证。
4. 管理员批准前，服务检查本批是否存在当前修订的整批通过记录、关联链和未处理项，并向 GitHub 核实 PR head/base 和目标分支。编辑候选或规则会使旧验收失效；补交整批报告后需要重新审批。管理员可以再次核对批准；核对失败即暂停。首版不会定时重测，也不会合并、打标签或发布。
5. 发行历史由管理员同步，来源是 GitHub Releases 的实际发布时间；草稿与批准不算发布。一个版本行分别显示前后端，缺失的一侧留空。

界面取舍见[设计说明](docs/design.md)。MCP 不允许管理账号、签发 Key、审批、修改规则、合并或发布。

## 验证

```sh
npm ci
npm run build
cargo fmt --all -- --check
cargo test --locked
cargo build --locked
python3 tests/smoke.py target/debug/release-gate
```

如需重跑浏览器验收及截图（需要 Node.js）：

```sh
cargo build --locked
npx playwright install chromium --only-shell
npm run test:browser
```

脚本使用临时数据库和演示数据，截图写入 `test-results/platform`，不连接生产实例。已有 Chromium 可用 `DESK_CHROMIUM_BINARY` 指定。

这个工程包含源码和测试，不包含旧工作台的私有意见、审批、截图、会话或凭据。现有工作台未迁移、未替换。SQLite 文件含私有评审结果，请使用受限的持久卷，并用 SQLite backup 命令做一致备份。

部署到 Railway：见 [Railway 部署说明](docs/railway.md)。必须挂持久卷才可用于保存评审记录。
