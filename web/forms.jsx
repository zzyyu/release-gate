import { useEffect, useRef, useState } from "react";
import {
  api,
  date,
  isOpen,
  lanes,
  link,
  refName,
  results,
  rules,
} from "./shared.jsx";

function Input({ label, ...props }) {
  return (
    <label>
      {label}
      <input {...props} />
    </label>
  );
}
function TextArea({ label, ...props }) {
  return (
    <label>
      {label}
      <textarea {...props} />
    </label>
  );
}
function Select({ label, options, ...props }) {
  return (
    <label>
      {label}
      <select {...props}>
        {Object.entries(options).map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
export function Modal({ title, submit, onClose, onSubmit, children }) {
  const dialog = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => {
      if (node.open) node.close();
    };
  }, []);
  async function save(e) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setError("");
    try {
      await onSubmit(fields, form);
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <form className="dialog-box" onSubmit={save}>
        <h2 id="dialog-title">{title}</h2>
        <div className="fields">{children}</div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="bar">
          <button
            className="btn"
            type="button"
            onClick={onClose}
            disabled={busy}
          >
            取消
          </button>
          <button className="btn primary" type="submit" disabled={busy}>
            {submit}
          </button>
        </div>
      </form>
    </dialog>
  );
}
const value = (data, key) => String(data.get(key) ?? "");
const trimmed = (data, key) => value(data, key).trim();

export function Login({ close, refresh }) {
  return (
    <Modal
      title="账号登录"
      submit="登录"
      onClose={close}
      onSubmit={async (data) => {
        await api("/api/login", {
          username: trimmed(data, "username"),
          password: value(data, "password"),
        });
        if (!(await refresh())) throw new Error("登录状态未生效。");
      }}
    >
      <Input
        label="用户名"
        name="username"
        defaultValue="admin"
        autoComplete="username"
        required
      />
      <Input
        name="password"
        label="密码"
        type="password"
        autoComplete="current-password"
        required
      />
    </Modal>
  );
}
export function NewRelease({ close, mutate, onCreated }) {
  return (
    <Modal
      title="新建版本"
      submit="新建"
      onClose={close}
      onSubmit={async (data) => {
        const version = trimmed(data, "version");
        const result = await mutate(
          {
            action: "create_release",
            version,
            summary: value(data, "summary"),
          },
          "已新建版本",
        );
        onCreated(result.desk?.releases?.find((r) => r.version === version));
      }}
    >
      <Input
        name="version"
        label="版本号"
        placeholder="v0.2.0-rc.1"
        required
        maxLength={80}
      />
      <TextArea
        name="summary"
        label="版本说明"
        maxLength={3000}
        placeholder="可选"
      />
    </Modal>
  );
}
function PrPicker({ name, label, choices, values }) {
  return (
    <fieldset className="pr-picker">
      <legend>{label}</legend>
      {choices.length ? (
        <div className="pr-options">
          {choices.map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                name={name}
                value={p.id}
                defaultChecked={values?.includes(p.id)}
              />
              <span>
                <strong>PR #{p.number}</strong>
                {p.title}
              </span>
            </label>
          ))}
        </div>
      ) : (
        <p className="meta">版本里还没有可关联的 PR。</p>
      )}
    </fieldset>
  );
}
export function EditItem({ release: r, item, close, mutate, onSaved }) {
  const [url, setUrl] = useState("");
  const issue = item ? item.kind === "issue" : url.includes("/issues/");
  const choices = r.items.filter(
    (x) => x.kind === "pr" && x.id !== item?.id && isOpen(x),
  );
  return (
    <Modal
      title={item ? "编辑条目" : "添加 PR 或 Issue"}
      submit="保存"
      onClose={close}
      onSubmit={async (data) => {
        const lane = value(data, "lane");
        await mutate(
          {
            action: item ? "change_item" : "add_item",
            release_id: r.id,
            ...(item
              ? { item_id: item.id, expected_revision: r.revision }
              : { url: url.trim(), title: trimmed(data, "title") }),
            lane,
            summary: value(data, "summary"),
            depends_on: data.getAll("deps").map(Number),
            resolved_by: issue ? data.getAll("resolved").map(Number) : [],
            base_ref: trimmed(data, "base_ref"),
            ...(trimmed(data, "head") ? { head: trimmed(data, "head") } : {}),
            ...(trimmed(data, "base") ? { base: trimmed(data, "base") } : {}),
          },
          "已保存条目",
        );
        onSaved(lane);
      }}
    >
      {item ? (
        <p className="muted">{item.title}</p>
      ) : (
        <>
          <Input
            name="url"
            label="GitHub 链接"
            type="url"
            required
            placeholder="https://github.com/…/pull/9"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <Input name="title" label="标题" required maxLength={240} />
        </>
      )}
      <Select
        name="lane"
        label="归属"
        options={lanes}
        defaultValue={item?.lane || "pending"}
      />
      <TextArea
        name="summary"
        label="评审意见／摘要"
        defaultValue={item?.summary || ""}
        maxLength={3000}
      />
      <details
        className="advanced"
        open={
          Boolean(item?.depends_on?.length || item?.resolved_by?.length) ||
          undefined
        }
      >
        <summary>关联 PR 与提交</summary>
        <div>
          <PrPicker
            name="deps"
            label="前置 PR"
            choices={choices}
            values={item?.depends_on}
          />
          {issue && (
            <PrPicker
              name="resolved"
              label="修复此 Issue 的 PR"
              choices={choices}
              values={item?.resolved_by}
            />
          )}
        </div>
        {!issue && (
          <div className="fields">
            <Input
              name="base_ref"
              label="实际 Base 分支"
              defaultValue={item?.base_ref}
              placeholder="后端 dev / 前端 main；叠加 PR 填实际基线"
              maxLength={120}
            />
            <div className="field-pair">
              <Input
                name="head"
                label="Head SHA"
                defaultValue={item?.head}
                maxLength={40}
              />
              <Input
                name="base"
                label="Base SHA"
                defaultValue={item?.base}
                maxLength={40}
              />
            </div>
          </div>
        )}
      </details>
    </Modal>
  );
}
function fileBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(new Error("无法读取 " + file.name));
    reader.readAsDataURL(file);
  });
}
export function Upload({ release: r, close, mutate, item, batch }) {
  const [scope, setScope] = useState(batch ? "batch" : "item");
  const [status, setStatus] = useState("untested");
  const options = {
    "": "不关联",
    ...Object.fromEntries(
      r.items.filter(isOpen).map((x) => [x.id, refName(x) + "：" + x.title]),
    ),
  };
  return (
    <Modal
      title="上传测试记录"
      submit="上传"
      onClose={close}
      onSubmit={async (data, form) => {
        const files = Array.from(form.elements.files.files);
        if (files.length > 8 || files.some((f) => f.size > 5 * 1024 * 1024))
          throw new Error("最多 8 个附件，单个不能超过 5 MiB。");
        if (files.reduce((n, f) => n + f.size, 0) > 8 * 1024 * 1024)
          throw new Error("本次附件总计不能超过 8 MiB。");
        const attachments = await Promise.all(
          files.map(async (f) => ({
            name: f.name,
            data_base64: await fileBase64(f),
          })),
        );
        await mutate(
          {
            action: "upload_test_record",
            release_id: r.id,
            label: value(data, "label"),
            scope,
            status: value(data, "status"),
            summary: value(data, "summary"),
            expected_revision: r.revision,
            ...(scope === "item" && value(data, "item_id")
              ? { item_id: Number(value(data, "item_id")) }
              : {}),
            engine_sha: trimmed(data, "engine_sha"),
            chat_sha: trimmed(data, "chat_sha"),
            attachments,
          },
          "已上传测试记录",
        );
      }}
    >
      <Input
        name="label"
        label="标题"
        required
        maxLength={160}
        placeholder="例如：会话恢复联调"
      />
      <div className="field-pair">
        <Select
          name="status"
          label="结果"
          options={results}
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        />
        <Select
          name="scope"
          label="范围"
          options={{ item: "单项", batch: "整批" }}
          value={scope}
          onChange={(e) => setScope(e.target.value)}
        />
      </div>
      <TextArea
        name="summary"
        label="改前、改后和验证结果"
        maxLength={10000}
        required
      />
      <Select
        name="item_id"
        label="关联条目（仅单项测试）"
        options={options}
        defaultValue={item?.id ?? ""}
        disabled={scope !== "item"}
      />
      <div className="field-pair">
        <Input
          name="engine_sha"
          label="后端 dev SHA"
          maxLength={40}
          required={scope === "batch" && status === "pass"}
          pattern="[0-9a-f]{40}"
        />
        <Input
          name="chat_sha"
          label="前端 main SHA"
          maxLength={40}
          required={scope === "batch" && status === "pass"}
          pattern="[0-9a-f]{40}"
        />
      </div>
      <Input
        name="files"
        label="证据（最多 8 个，单个 ≤ 5 MiB）"
        type="file"
        multiple
        accept=".png,.jpg,.jpeg,.md,.txt,.log"
      />
    </Modal>
  );
}
export function Approve({ release: r, close, mutate }) {
  return (
    <Modal
      title={"批准 " + r.version}
      submit="批准本批"
      onClose={close}
      onSubmit={() =>
        mutate(
          {
            action: "approve_release",
            release_id: r.id,
            expected_revision: r.revision,
          },
          "管理员已批准当前验收批次",
        )
      }
    >
      <p className="muted">
        只批准当前验收批次。不会自动合并 PR、打标签或发布。
      </p>
      <p className="meta">提交前会重新核对目标分支、PR 提交和本轮验收。</p>
    </Modal>
  );
}
export function Rules({ admin, current, mutate, notify }) {
  const [busy, setBusy] = useState(false);
  async function save(e) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    setBusy(true);
    try {
      await mutate(
        {
          action: "set_rules",
          ...Object.fromEntries(
            Object.keys(rules).map((k) => [k, value(data, k)]),
          ),
        },
        "规则已保存",
      );
    } catch (e) {
      notify(e.message, true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-title">
        <h1>规则</h1>
      </div>
      <form className="fields" onSubmit={save}>
        <div className="rule-grid">
          {Object.entries(rules).map(([name, label]) => (
            <section className="box" key={name}>
              <TextArea
                name={name}
                label={label}
                readOnly={!admin}
                defaultValue={current?.[name] || ""}
                maxLength={6000}
              />
            </section>
          ))}
        </div>
        <div className="bar">
          <button
            className="btn primary"
            type="submit"
            hidden={!admin}
            disabled={busy || !admin}
          >
            保存规则
          </button>
        </div>
      </form>
    </>
  );
}
export function ReleaseHistory({ entries, error, admin, mutate, notify }) {
  const [busy, setBusy] = useState(false);
  async function sync() {
    setBusy(true);
    try {
      await mutate({ action: "sync_history" }, "已同步 GitHub 发版记录");
    } catch (e) {
      notify(e.message, true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-title">
        <h1>发版记录</h1>
        {admin && (
          <button className="btn" disabled={busy} onClick={sync}>
            同步 GitHub 发版记录
          </button>
        )}
      </div>
      {error ? (
        <p className="muted">{error}</p>
      ) : entries.length ? (
        <div className="history">
          <div className="hist-row header">
            <span>版本</span>
            <span>最近发布时间（北京时间）</span>
            <span>后端</span>
            <span>前端</span>
          </div>
          {entries.map((h) => (
            <article className="hist-row box" key={h.version}>
              <strong className="hist-version">{h.version}</strong>
              <span>{date(h.published_at)}</span>
              {[
                ["engine", "后端"],
                ["chat", "前端"],
              ].map(([side, label]) => (
                <span key={side} className="hist-repo" data-label={label}>
                  {h[side + "_url"] ? (
                    <>
                      {link("GitHub 发布页", h[side + "_url"])}
                      {h[side + "_published_at"] && (
                        <p className="meta">
                          {date(h[side + "_published_at"])}
                        </p>
                      )}
                    </>
                  ) : (
                    "—"
                  )}
                </span>
              ))}
            </article>
          ))}
        </div>
      ) : (
        <section className="box empty-state">
          <h2>暂无已发布版本</h2>
        </section>
      )}
    </>
  );
}
