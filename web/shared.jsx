const lanes = {
  pending: "待处理",
  included: "已纳入",
  excluded: "不纳入",
};
const results = {
  pass: "通过",
  fail: "未通过",
  partial: "部分通过",
  untested: "未测",
};
const releases = {
  draft: "待发版",
  approved: "已批准",
  paused: "已暂停",
  published: "已发布",
};
const rules = {
  selection: "挑选规则",
  review: "审核规则",
  test: "测试规则",
  release: "发版规则",
};
const txt = (text, className) => <p className={className}>{text}</p>;
const btn = (label, onClick, extraClass = "", attrs = {}) => (
  <button
    className={"btn " + extraClass}
    type="button"
    onClick={onClick}
    {...attrs}
  >
    {label}
  </button>
);
const badge = (label, tone) => (
  <span className="badge" data-tone={tone}>
    {label}
  </span>
);
function safeGitHub(url) {
  try {
    const u = new URL(url);
    if (u.origin === "https://github.com" && !u.username && !u.password)
      return u.href;
  } catch {}
  return null;
}
function link(label, url, cls, key) {
  const h = safeGitHub(url);
  return h ? (
    <a
      key={key}
      href={h}
      className={cls}
      target="_blank"
      rel="noopener noreferrer"
    >
      {label}
    </a>
  ) : (
    <span key={key} className={cls}>
      {label}
    </span>
  );
}
function date(value) {
  if (!value) return "—";
  let d = new Date(
    typeof value === "number" && value < 1e12 ? value * 1000 : value,
  );
  if (Number.isNaN(d.getTime())) return String(value);
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
}
async function api(path, body) {
  const opts = {
    cache: "no-store",
    credentials: "same-origin",
  };
  if (body !== undefined)
    Object.assign(opts, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Desk-Request": "1",
      },
      body: JSON.stringify(body),
    });
  const response = await fetch(path, opts);
  const data = await response.json().catch(() => null);
  if (!response.ok)
    throw Object.assign(
      new Error(data?.error || "请求失败（" + response.status + "）"),
      {
        status: response.status,
      },
    );
  return data || {};
}
function empty(t) {
  return <div className="placeholder">{t}</div>;
}
function isOpen(x) {
  return (
    !["closed", "merged"].includes(x.pr_state) &&
    !["closed", "merged"].includes(x.state)
  );
}
const refName = (x) => (x.kind === "pr" ? "PR" : "Issue") + " #" + x.number;
function prRefs(r, ids) {
  return ids
    .map((id) => r.items.find((x) => x.id === id))
    .filter(Boolean)
    .map((x) => link(refName(x), x.url, "related-ref", x.id));
}
function where(path, r, item) {
  const q = new URLSearchParams();
  if (r) {
    q.set("version", r.id);
    if (item) q.set("item", item);
  }
  return q.size ? path + "?" + q : path;
}
const pages = [
  [
    "overview",
    "/",
    "版本总览",
    "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  ],
  [
    "queue",
    "/queue",
    "变更评审",
    "M8 6h13 M8 12h13 M8 18h13 M3 6h1 M3 12h1 M3 18h1",
  ],
  [
    "evidence",
    "/evidence",
    "测试证据",
    "M6 3h9l4 4v14H6z M14 3v5h5 M9 13h7 M9 17h7",
  ],
  [
    "history",
    "/releases",
    "发版记录",
    "M3 12a9 9 0 1 0 2-5 M3 4v5h5 M12 7v6l4 2",
  ],
  [
    "rules",
    "/rules",
    "审核规则",
    "M5 6h14 M5 12h14 M5 18h14 M9 3v6 M15 9v6 M11 15v6",
  ],
  [
    "users",
    "/users",
    "用户管理",
    "M4 20v-3h16v3 M8 9a4 4 0 1 0 8 0a4 4 0 1 0-8 0",
  ],
];
export {
  txt,
  btn,
  badge,
  safeGitHub,
  link,
  date,
  api,
  empty,
  isOpen,
  refName,
  prRefs,
  where,
  lanes,
  results,
  releases,
  rules,
  pages,
};
