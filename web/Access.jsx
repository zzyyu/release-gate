import { useEffect, useState } from "react";
import { api, btn } from "./shared.jsx";
import { Modal } from "./forms.jsx";

function Table({ columns, children }) {
  return (
    <div className="access-table">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
function Secret({ issued, close }) {
  const [message, setMessage] = useState("仅显示一次，请保存到 Agent 密钥库。");
  async function copy() {
    try {
      await navigator.clipboard.writeText(issued.key);
      setMessage("已复制");
    } catch {
      setMessage("请手动复制密钥。");
    }
  }
  return (
    <Modal
      title={"MCP Key #" + issued.id}
      submit="完成"
      onClose={close}
      onSubmit={() => {}}
    >
      <p>{message}</p>
      <textarea
        aria-label="新密钥"
        readOnly
        rows={3}
        value={issued.key}
        onFocus={(e) => e.target.select()}
      />
      {btn("复制 Key", copy)}
    </Modal>
  );
}

export function Access({ me, notify }) {
  const [data, setData] = useState(null);
  const [action, setAction] = useState(null);
  const [issued, setIssued] = useState(null);
  const close = () => setAction(null);
  async function reload() {
    try {
      setData(await api("/api/access"));
    } catch (e) {
      notify(e.message, true);
    }
  }
  useEffect(() => {
    void reload();
  }, []);
  function open(title, submit, payload, fields) {
    setAction({ title, submit, payload, fields });
  }
  async function save(form) {
    const payload = { ...action.payload, ...Object.fromEntries(form) };
    if (payload.action === "issue_key") {
      payload.write = form.has("write");
      payload.download = form.has("download");
    }
    const result = await api("/api/access", payload);
    if (result.key) setIssued(result);
    else notify("已保存");
    void reload();
  }
  function account(name) {
    open(
      name ? "重置密码" : "新建用户",
      "保存",
      name ? { action: "reset_password", name } : { action: "create_user" },
      <>
        {name ? (
          <p>{name}</p>
        ) : (
          <>
            <label>
              用户名
              <input
                name="name"
                required
                maxLength={48}
                autoComplete="off"
                placeholder="英文、数字、点、下划线或短横线"
              />
            </label>
            <label>
              角色
              <select name="role">
                <option value="reviewer">评审员</option>
                <option value="admin">管理员</option>
              </select>
            </label>
            <p className="meta">
              评审员可查看全部版本、编辑变更和提交测试。管理员还可审批、维护规则、管理用户和
              Key。
            </p>
          </>
        )}
        <label>
          新密码
          <input
            type="password"
            name="password"
            required
            minLength={16}
            autoComplete="new-password"
            placeholder="至少 16 个字符"
          />
        </label>
      </>,
    );
  }
  function issue() {
    open(
      "生成 MCP Key",
      "生成",
      { action: "issue_key" },
      <>
        <label>
          Agent 名称
          <input
            name="name"
            required
            maxLength={80}
            placeholder="例如 nightly-qa"
          />
        </label>
        <p className="meta">
          默认可读取所有版本、规则、PR、Issue、测试报告正文和附件清单。
        </p>
        <label className="permission">
          <input type="checkbox" name="write" />
          允许创建草稿、登记和更新变更、上传测试记录与附件
        </label>
        <label className="permission">
          <input type="checkbox" name="download" />
          允许下载全部测试附件
        </label>
      </>,
    );
  }
  if (!data) return btn("重新加载", reload);
  return (
    <>
      <div className="page-title">
        <h1>用户管理</h1>
        {btn("新建用户", () => account(), "primary")}
      </div>
      <Table columns={["用户名", "角色", "状态", "操作"]}>
        {data.users.map((u) => (
          <tr key={u.name}>
            <td>{u.name}</td>
            <td>{u.role === "admin" ? "管理员" : "评审员"}</td>
            <td>{u.enabled ? "正常" : "已停用"}</td>
            <td>
              {u.name === "admin" ? (
                "初始账号 · 由环境变量管理"
              ) : u.name === me.name ? (
                "当前账号"
              ) : (
                <div className="actions">
                  {btn("重置密码", () => account(u.name), "mini")}
                  {btn(
                    u.enabled ? "停用" : "启用",
                    () =>
                      open(
                        "修改账号状态",
                        "确认",
                        {
                          action: "enable_user",
                          name: u.name,
                          enabled: !u.enabled,
                        },
                        <p>
                          {u.name}
                          {u.enabled
                            ? " 将退出所有会话。独立签发的 Key 需另行撤销。"
                            : " 将恢复登录权限。"}
                        </p>,
                      ),
                    "mini",
                  )}
                </div>
              )}
            </td>
          </tr>
        ))}
      </Table>
      <div className="page-title">
        <h2>MCP 接入</h2>
        {btn("生成 MCP Key", issue, "primary")}
      </div>
      <p className="access-url">
        <code>{location.origin}/mcp</code> · Streamable HTTP · Authorization:
        Bearer &lt;Key&gt;
      </p>
      {data.keys.length ? (
        <Table
          columns={[
            "编号",
            "Agent",
            "权限",
            "签发人",
            "创建时间 (UTC)",
            "最后调用 (UTC)",
            "操作",
          ]}
        >
          {data.keys.map((k) => (
            <tr key={k.id}>
              <td>#{k.id}</td>
              <td>{k.name}</td>
              <td>
                {["读取", k.write && "写入", k.download && "下载"]
                  .filter(Boolean)
                  .join(" / ")}
              </td>
              <td>{k.issuer}</td>
              <td>{k.created}</td>
              <td>{k.last_used || "未使用"}</td>
              <td>
                {k.revoked
                  ? "已撤销"
                  : btn(
                      "撤销",
                      () =>
                        open(
                          "撤销 Key",
                          "确认",
                          { action: "revoke_key", id: k.id },
                          <p>
                            #{k.id} {k.name} 将无法继续调用 MCP。
                          </p>,
                        ),
                      "mini",
                    )}
              </td>
            </tr>
          ))}
        </Table>
      ) : (
        <p className="muted">
          暂无 Key。为每个 Agent 单独签发，便于追踪记录来源。
        </p>
      )}
      {data.legacy && (
        <p className="meta">
          已启用旧版环境令牌。移除 DESK_MCP_TOKEN 并重启后停用。
        </p>
      )}
      {action && (
        <Modal
          title={action.title}
          submit={action.submit}
          onClose={close}
          onSubmit={save}
        >
          {action.fields}
        </Modal>
      )}
      {issued && <Secret issued={issued} close={() => setIssued(null)} />}
    </>
  );
}
