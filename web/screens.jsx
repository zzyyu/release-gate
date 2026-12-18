import { useState } from "react";
import {
  txt,
  btn,
  badge,
  link,
  date,
  empty,
  isOpen,
  refName,
  prRefs,
  where,
  lanes,
  results,
  releases,
} from "./shared.jsx";
function ItemCard({ release: r, item, activeItem, onOpen, onEdit }) {
  const ref = refName(item);
  const deps = prRefs(r, item.depends_on || []),
    fixes = prRefs(r, item.resolved_by || []);
  return (
    <article
      className="queue-row"
      data-selected={item.id === activeItem ? "true" : null}
    >
      <div className="row-ref">{link(ref, item.url, "ref")}</div>
      <div className="row-story">
        <h3>
          <button
            type="button"
            className="row-open"
            aria-pressed={String(item.id === activeItem)}
            onClick={() => onOpen(item.id)}
          >
            {item.title}
          </button>
        </h3>
        {item.id !== activeItem &&
          item.summary &&
          txt(item.summary, "row-note")}
        {deps.length > 0 && <p className="row-links">前置{deps}</p>}
        {fixes.length > 0 && <p className="row-links">修复{fixes}</p>}
        {item.head && (
          <details className="row-commits">
            <summary>提交</summary>
            <code title={item.head}>{item.head.slice(0, 9)}</code>
            {item.base && (
              <code title={item.base}>{item.base.slice(0, 9)}</code>
            )}
            {item.base_ref}
          </details>
        )}
      </div>
      {btn("编辑", () => onEdit(item), "mini", {
        "aria-label": "编辑 " + ref,
      })}
    </article>
  );
}
function Queue({
  release: r,
  preview = false,
  activeLane,
  activeItem,
  queueFilter,
  kind,
  onKind,
  onClear,
  searchTerm,
  onOpen,
  onEdit,
  onLane,
  onFilter,
  onSearch,
}) {
  const rows = (r.items || []).filter(isOpen);
  const [overview, setOverview] = useState("all");
  const visibleLane = preview ? overview : activeLane;
  const visibleRows = rows.filter(
    (x) => visibleLane === "all" || x.lane === visibleLane,
  );
  const tabs = (
    <nav className="queue-tabs" aria-label="归属筛选">
      {Object.entries(preview ? { all: "全部", ...lanes } : lanes).map(
        ([k, v]) => (
          <button
            key={k}
            type="button"
            aria-pressed={String(visibleLane === k)}
            data-lane={k}
            onClick={() => (preview ? setOverview(k) : onLane(k))}
          >
            {v}
            <span>
              {rows.filter((x) => k === "all" || x.lane === k).length}
            </span>
          </button>
        ),
      )}
    </nav>
  );
  if (preview) {
    const latest = new Map(
      r.records
        .filter((t) => t.scope === "item" && t.item_id)
        .map((t) => [t.item_id, t]),
    );
    const target =
      Object.keys(lanes).find((k) => visibleRows.some((x) => x.lane === k)) ||
      "pending";
    return (
      <section className="changes surface" aria-label="版本变更">
        <div className="toolbar">
          {tabs}
          <div className="actions">
            {btn("添加变更", () => onEdit())}
            <a
              className="btn primary"
              href={where("/queue", r) + "&lane=" + target}
            >
              进入评审
            </a>
          </div>
        </div>
        {visibleRows.length ? (
          <table>
            <thead>
              <tr>
                {[
                  "仓库",
                  "编号",
                  "标题",
                  "评审意见",
                  "归属",
                  "单项测试",
                  "Head",
                ].map((t) => (
                  <th scope="col" key={t}>
                    {t}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((x) => {
                const t = latest.get(x.id);
                return (
                  <tr key={x.id}>
                    <td>{x.repo === "engine" ? "后端" : "前端"}</td>
                    <td>{link(refName(x), x.url, "ref")}</td>
                    <td>
                      <a href={where("/queue", r, x.id)} title={x.title}>
                        {x.title}
                      </a>
                    </td>
                    <td title={x.summary}>{x.summary || "—"}</td>
                    <td data-lane-name={x.lane}>{lanes[x.lane]}</td>
                    <td title={t?.label}>
                      {t
                        ? t.revision === r.revision
                          ? results[t.status]
                          : "已过期"
                        : "—"}
                    </td>
                    <td title={x.head}>
                      <code>{x.head?.slice(0, 7) || "—"}</code>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          empty("暂无变更")
        )}
      </section>
    );
  }
  const field = (
    <input
      name="query"
      key={searchTerm}
      aria-label="查找 PR 或 Issue"
      placeholder="编号、标题或评审意见"
      type="search"
      defaultValue={searchTerm}
    />
  );
  const filter = (
    <select
      value={queueFilter}
      aria-label="筛选仓库"
      onChange={(e) => onFilter(e.target.value)}
    >
      {[
        ["all", "全部仓库"],
        ["engine", "后端 dev"],
        ["chat", "前端 main"],
      ].map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  );
  const search = (
    <form
      className="queue-search"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(String(new FormData(e.currentTarget).get("query")).trim());
      }}
    >
      {field}
      <button className="btn" type="submit">
        查找
      </button>
      {filter}
      <select
        aria-label="筛选类型"
        value={kind}
        onChange={(e) => onKind(e.target.value)}
      >
        <option value="all">全部类型</option>
        <option value="pr">PR</option>
        <option value="issue">Issue</option>
      </select>
    </form>
  );
  const out = visibleRows.filter(
    (x) =>
      (kind === "all" || kind === x.kind) &&
      (queueFilter === "all" || queueFilter === x.repo) &&
      (!searchTerm ||
        [x.title, x.summary, x.number, refName(x)]
          .join(" ")
          .toLowerCase()
          .includes(searchTerm.toLowerCase().replace(/^#(?=\d)/, ""))),
  );
  return (
    <section className="queue surface" aria-label="变更清单">
      <div className="toolbar">
        {tabs}
        {btn("添加 PR 或 Issue", () => onEdit(), "primary")}
      </div>
      {search}
      {out.length ? (
        [
          ["engine", "后端", "dev"],
          ["chat", "前端", "main"],
        ]
          .filter(([k]) => out.some((x) => x.repo === k))
          .map(([repo, label, branch]) => (
            <section key={repo} className="repo-group">
              <header className="repo-head">
                <h3>{label}</h3>
                <code>{branch}</code>
              </header>
              {out
                .filter((x) => x.repo === repo)
                .map((x) => (
                  <ItemCard
                    key={x.id}
                    release={r}
                    item={x}
                    activeItem={activeItem}
                    onOpen={onOpen}
                    onEdit={onEdit}
                  />
                ))}
            </section>
          ))
      ) : visibleRows.length ? (
        <div className="blank">
          {empty("没有符合条件的条目")}
          {btn("清除筛选", onClear)}
        </div>
      ) : (
        empty(visibleLane === "pending" ? "没有待处理项" : "此分组没有条目")
      )}
    </section>
  );
}
function Readiness({ release: r, admin, onVerify, onApprove, onUpload }) {
  const rows = r.items.filter(isOpen);
  const picked = rows.filter((x) => x.lane === "included");
  const prs = new Set(picked.filter((x) => x.kind === "pr").map((x) => x.id));
  const batch = [...r.records]
    .reverse()
    .find((t) => t.scope === "batch" && t.revision === r.revision);
  const checks = [
    ["待处理变更", rows.filter((x) => x.lane === "pending")],
    [
      "Issue 缺少已纳入的修复 PR",
      picked.filter(
        (x) =>
          x.kind === "issue" &&
          (!x.resolved_by?.length || x.resolved_by.some((id) => !prs.has(id))),
      ),
    ],
    [
      "前置 PR 未纳入",
      picked.filter((x) => x.depends_on?.some((id) => !prs.has(id))),
    ],
    [
      "PR 缺少提交 SHA",
      picked.filter((x) => x.kind === "pr" && (!x.head || !x.base)),
    ],
  ].filter(([, items]) => items.length);
  const approved = r.status === "approved";
  const blocked = !!checks.length || !prs.size || batch?.status !== "pass";
  const dot = (ok) => (
    <span className="check-dot" data-wait={!ok} aria-hidden="true" />
  );
  return (
    <section className="readiness surface" aria-label="发版检查">
      <div className="section-head">
        <h2>发版检查</h2>
        {badge(
          approved ? "已批准" : blocked ? "未就绪" : "待核对",
          approved ? "pass" : blocked ? "partial" : "",
        )}
      </div>
      <ul className="checks">
        <li>
          {dot(prs.size)}
          {prs.size ? (
            "已纳入 PR"
          ) : (
            <a href={where("/queue", r)}>选择本批 PR →</a>
          )}
        </li>
        {checks.map(([label, items]) => (
          <li key={label}>
            {dot(false)}
            <details open={label !== "待处理变更" && items.length <= 3}>
              <summary>
                {label} · {items.length}
              </summary>
              {items.map((x) => (
                <a
                  key={x.id}
                  className="issue-link"
                  href={where("/queue", r, x.id)}
                >
                  {refName(x)} {x.title}
                </a>
              ))}
            </details>
          </li>
        ))}
        <li>
          {dot(batch?.status === "pass")}
          {batch?.status === "pass"
            ? "当前修订整批通过"
            : btn(
                batch
                  ? "整批" + results[batch.status] + " · 补交记录 →"
                  : "补充整批测试记录 →",
                onUpload,
                "inline",
              )}
        </li>
      </ul>
      {admin &&
        (approved
          ? btn("核对批准状态", onVerify)
          : btn("批准当前批次", onApprove, blocked ? "" : "primary", {
              disabled: blocked,
            }))}
    </section>
  );
}
function attachment(a) {
  const url = "/api/evidence/" + encodeURIComponent(a.id);
  if (a.mime === "image/png" || a.mime === "image/jpeg")
    return (
      <a
        key={a.id}
        className="attachment"
        href={url}
        target="_blank"
        rel="noopener"
      >
        <img src={url} alt={a.name} loading="lazy" />
        {a.name}
      </a>
    );
  return (
    <a key={a.id} className="attachment" href={url} download={a.name}>
      {a.name}
    </a>
  );
}
function recordHeadline(r, t) {
  return [
    t.scope === "batch" ? "整批" : "单项",
    r.items.find((x) => x.id === t.item_id)?.title,
    date(t.created_at),
    t.submitted_by,
  ]
    .filter(Boolean)
    .join(" / ");
}
function markEvidence(t, r) {
  return (
    <>
      {badge(results[t.status] || "未测", t.status)}
      {t.revision !== r.revision && badge("已过期", "partial")}
    </>
  );
}
function Evidence({
  release: r,
  preview = false,
  activeEvidence,
  onSelect,
  headingRef,
}) {
  const records = [...(r.records || [])].reverse();
  if (preview) {
    const t = records[0];
    return (
      <section className="evidence-pane surface">
        <div className="section-head">
          <h2>最近的测试证据</h2>
          <a href={where("/evidence", r)} className="minor-link">
            查看全部
          </a>
        </div>
        {t ? (
          <details className="evidence" open={true}>
            <summary>
              {t.label} {markEvidence(t, r)}
            </summary>
            <div className="evidence-body">
              {txt(recordHeadline(r, t), "meta")}
              {txt(t.summary, "report-excerpt")}
              {t.attachments?.length > 0 &&
                txt(t.attachments.length + " 个附件", "meta")}
            </div>
          </details>
        ) : (
          empty("还没有测试记录")
        )}
      </section>
    );
  }
  const t = records.find((x) => x.id === activeEvidence) || records[0];
  return (
    <div className="evidence-layout">
      <section className="surface evidence-list">
        <div className="section-head">
          <h2>测试记录</h2>
          <span className="meta">{records.length + " 条"}</span>
        </div>
        {records.length
          ? records.map((x) => (
              <button
                key={x.id}
                className="evidence-choice"
                type="button"
                aria-pressed={String(t?.id === x.id)}
                onClick={() => onSelect(x.id)}
              >
                <span className="label-line">
                  <strong>{x.label}</strong>
                  {markEvidence(x, r)}
                </span>
                <small className="meta">{recordHeadline(r, x)}</small>
              </button>
            ))
          : empty("上传测试记录后，可以在此核对原图和报告。")}
      </section>
      <section className="surface report-detail">
        {t ? (
          <>
            <div className="section-head">
              <h2 tabIndex={-1} ref={headingRef}>
                {t.label}
              </h2>
              <div className="label-line">{markEvidence(t, r)}</div>
            </div>
            {txt(recordHeadline(r, t) + " / 修订 " + t.revision, "meta")}
            {txt(t.summary, "report-body")}
            {renderAttachments(t.attachments || [])}
          </>
        ) : (
          <div className="blank-report">
            <h2>没有可查看的测试记录</h2>
          </div>
        )}
      </section>
    </div>
  );
}
function renderAttachments(files) {
  const isImage = (a) => a.mime === "image/png" || a.mime === "image/jpeg";
  const mark = {
    before: /(?:before|修复前|改前)/i,
    after: /(?:after|修复后|改后)/i,
  };
  const groups = new Map();
  for (const f of files.filter(isImage)) {
    const name = f.name.replace(/\.[^.]+$/, "");
    const before = mark.before.test(name),
      after = mark.after.test(name);
    if (before === after) continue;
    const side = before ? "before" : "after";
    const stem = name
      .replace(mark[side], "")
      .replace(/[-_\s]+/g, "")
      .toLowerCase();
    if (!groups.has(stem))
      groups.set(stem, {
        before: [],
        after: [],
      });
    groups.get(stem)[side].push(f);
  }
  const pairs = [...groups.values()].filter(
    (g) => g.before.length === 1 && g.after.length === 1,
  );
  const paired = new Set(pairs.flatMap((g) => [g.before[0], g.after[0]]));
  const other = files.filter((x) => !paired.has(x));
  return (
    <>
      {pairs.map((g) => (
        <div
          key={g.before[0].id}
          className="comparison"
          aria-label="改前改后对比"
        >
          {[
            [g.before[0], "改前"],
            [g.after[0], "改后"],
          ].map(([x, title]) => (
            <figure key={title}>
              <figcaption>{title}</figcaption>
              {attachment(x)}
            </figure>
          ))}
        </div>
      ))}
      {other.length > 0 && (
        <div className="attachment-grid">{other.map(attachment)}</div>
      )}
    </>
  );
}
function ReleaseHeader({ release: r, kind, onUpload, onCreate }) {
  const label =
    kind === "queue"
      ? "变更评审"
      : kind === "evidence"
        ? "测试证据"
        : r.version;
  const extra =
    kind === "evidence" ? (
      btn("上传测试记录", onUpload, "primary")
    ) : kind === "queue" ? (
      <a className="btn" href={where("/", r)}>
        返回版本总览
      </a>
    ) : (
      onCreate && btn("新建版本", onCreate, "primary")
    );
  return (
    <section className="release-heading">
      <div>
        <div className="version-title">
          <h1>{label}</h1>
          {badge(
            releases[r.status] || "待发版",
            r.status === "approved" ? "pass" : "",
          )}
        </div>
        {kind === "overview" && r.summary && txt(r.summary, "version-summary")}
        <p className="version-meta">
          {kind === "overview" && r.source && <span>来源 {r.source}</span>}
          {kind !== "overview" && <span>{r.version}</span>}
          <span>{"修订 " + r.revision}</span>
          {r.approved_at && <span>{"批准于 " + date(r.approved_at)}</span>}
        </p>
      </div>
      {extra}
    </section>
  );
}
function ItemInspector({
  release: r,
  activeItem,
  headingRef,
  onEdit,
  onUpload,
}) {
  const x = (r.items || []).find((p) => isOpen(p) && p.id === activeItem);
  return (
    <aside className="item-inspector surface" aria-label="条目详情">
      {x ? (
        <>
          <div className="section-head">
            {link(refName(x), x.url, "ref")}
            {badge(
              lanes[x.lane] || "待处理",
              x.lane === "pending" ? "partial" : "",
            )}
          </div>
          <h2 tabIndex={-1} ref={headingRef}>
            {x.title}
          </h2>
          {txt(
            x.repo === "engine"
              ? "后端 / " + (x.base_ref || "dev")
              : "前端 / " + (x.base_ref || "main"),
            "meta",
          )}
          <section>
            <h3>评审意见</h3>
            {x.summary ? txt(x.summary, "report-body") : empty("未写评审意见")}
          </section>
          {x.depends_on?.length > 0 && (
            <section>
              <h3>前置 PR</h3>
              <p className="row-links">{prRefs(r, x.depends_on)}</p>
            </section>
          )}
          {x.resolved_by?.length > 0 && (
            <section>
              <h3>处理 PR</h3>
              <p className="row-links">{prRefs(r, x.resolved_by)}</p>
            </section>
          )}
          {(x.head || x.base) && (
            <details className="advanced">
              <summary>提交</summary>
              {x.head && txt("Head " + x.head, "meta")}
              {x.base && txt("Base " + x.base, "meta")}
            </details>
          )}
          {x.source && txt("来源 " + x.source, "meta")}
          <div className="actions">
            {btn("编辑当前条目", () => onEdit(x), "primary")}
            {btn("记录单项测试", () => onUpload(x))}
          </div>
        </>
      ) : (
        <>
          <h2>条目详情</h2>
          <p className="muted">从清单选择一项，查看意见、关联 PR 和提交。</p>
        </>
      )}
    </aside>
  );
}
export { Queue, Readiness, Evidence, ReleaseHeader, ItemInspector };
