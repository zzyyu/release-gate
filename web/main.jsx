import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Access } from "./Access.jsx";
import { Brand, productName } from "./Brand.jsx";
import { api, isOpen, pages, where } from "./shared.jsx";
import {
  Evidence,
  ItemInspector,
  Queue,
  Readiness,
  ReleaseHeader,
} from "./screens.jsx";
import {
  Approve,
  EditItem,
  Login,
  NewRelease,
  ReleaseHistory,
  Rules,
  Upload,
} from "./forms.jsx";

const hasVersion = (p) => ["overview", "queue", "evidence"].includes(p);
const route =
  pages.find((p) => p[1] === window.location.pathname)?.[0] || "overview";
const query = new URLSearchParams(window.location.search);

function App() {
  const [load, setLoad] = useState({
    desk: null,
    history: [],
    pageError: "",
    historyError: "",
    loading: true,
  });
  const [version, setVersion] = useState(
    () => query.get("version") ?? sessionStorage.getItem("desk-version"),
  );
  const [itemId, setItemId] = useState(() =>
    route === "queue" ? Number(query.get("item")) || null : null,
  );
  const [lane, setLane] = useState(
    ["pending", "included", "excluded"].includes(query.get("lane"))
      ? query.get("lane")
      : null,
  );
  const [kind, setKind] = useState("all");
  const [repo, setRepo] = useState("all");
  const [search, setSearch] = useState("");
  const [evidenceId, setEvidenceId] = useState(null);
  const [modal, setModal] = useState(null);
  const [menu, setMenu] = useState(false);
  const [notice, setNotice] = useState({ text: "", error: false });
  const [focus, setFocus] = useState(null);
  const itemHeading = useRef(null),
    reportHeading = useRef(null);
  const nav = useRef(null),
    menuButton = useRef(null);
  const { desk, history, pageError, historyError, loading } = load;
  const admin = desk?.me.role === "admin";
  const page =
    (route === "users" && !admin) || (route === "rules" && !desk)
      ? "overview"
      : route;
  const label = pages.find((p) => p[0] === page)?.[2] || "版本总览";
  const r =
    desk?.releases.find((x) => String(x.id) === String(version)) ??
    desk?.releases.at(-1);
  const item = r?.items.find((x) => x.id === itemId && isOpen(x));
  const activeLane = lane ?? item?.lane ?? "pending";
  const notify = (text = "", error = false) => setNotice({ text, error });

  async function refresh() {
    const [pub, priv] = await Promise.allSettled([
      api("/api/public"),
      api("/api/desk"),
    ]);
    const nextDesk = priv.status === "fulfilled" ? priv.value : null;
    setLoad({
      desk: nextDesk,
      loading: false,
      history: pub.status === "fulfilled" ? pub.value.releases || [] : [],
      historyError: pub.status === "rejected" ? pub.reason.message : "",
      pageError:
        priv.status === "rejected" && ![401, 403].includes(priv.reason.status)
          ? priv.reason.message
          : "",
    });
    return nextDesk;
  }
  useEffect(() => {
    void refresh();
  }, []);
  useEffect(() => {
    document.title = label + " · " + productName;
  }, [label]);
  useEffect(() => {
    if (r) sessionStorage.setItem("desk-version", String(r.id));
  }, [r?.id]);
  useLayoutEffect(() => {
    if (focus?.target === "item") itemHeading.current?.focus();
    if (focus?.target === "report") reportHeading.current?.focus();
  }, [focus]);
  useEffect(() => {
    if (!menu) return;
    nav.current?.querySelector("a")?.focus();
    function keydown(e) {
      if (e.key === "Escape" && !modal) {
        setMenu(false);
        menuButton.current?.focus();
      }
    }
    document.addEventListener("keydown", keydown);
    document.body.classList.add("nav-open");
    return () => {
      document.removeEventListener("keydown", keydown);
      document.body.classList.remove("nav-open");
    };
  }, [menu, modal]);

  function selectVersion(next) {
    setVersion(next.id);
    setItemId(null);
    setLane(null);
    setRepo("all");
    setKind("all");
    setSearch("");
    setEvidenceId(null);
    window.history.replaceState(
      null,
      "",
      where(window.location.pathname, next),
    );
  }
  function selectItem(id, nextLane = activeLane) {
    setItemId(id);
    setLane(nextLane);
    if (page === "queue")
      window.history.replaceState(
        null,
        "",
        where("/queue", r, id) + "&lane=" + nextLane,
      );
    if (id) setFocus({ target: "item" });
  }
  async function mutate(action, message) {
    const result = await api("/api/action", action);
    const updated = await refresh();
    notify(message);
    return { result, desk: updated };
  }
  async function logout() {
    try {
      await api("/api/logout", {});
      setLoad((old) => ({ ...old, desk: null }));
      setVersion(null);
      setLane(null);
      setItemId(null);
      setEvidenceId(null);
      setRepo("all");
      setKind("all");
      setSearch("");
      setModal(null);
      sessionStorage.removeItem("desk-version");
      notify();
      await refresh();
    } catch (e) {
      notify(e.message, true);
    }
  }
  async function verify() {
    try {
      await mutate(
        {
          action: "verify_release",
          release_id: r.id,
          expected_revision: r.revision,
        },
        "GitHub 核对通过，批准仍有效",
      );
    } catch (e) {
      await refresh();
      notify(e.message, true);
    }
  }

  const open = (name, item) => setModal({ name, item });
  const close = () => setModal(null);
  const create = () => open("create");
  const queueProps = {
    release: r,
    activeLane,
    activeItem: item?.id,
    queueFilter: repo,
    kind,
    onKind: (k) => {
      setKind(k);
      selectItem(null);
    },
    onClear: () => {
      setSearch("");
      setRepo("all");
      setKind("all");
      selectItem(null);
    },
    searchTerm: search,
    onOpen: selectItem,
    onEdit: (x) => open("edit", x),
    onLane: (k) => {
      setLane(k);
      selectItem(null, k);
    },
    onFilter: (k) => {
      setRepo(k);
      selectItem(null);
    },
    onSearch: (k) => {
      setSearch(k);
      selectItem(null);
    },
  };
  let content;
  if (loading) content = <p className="muted">正在读取工作台…</p>;
  else if (page === "history")
    content = (
      <ReleaseHistory
        entries={history}
        error={historyError}
        admin={admin}
        mutate={mutate}
        notify={notify}
      />
    );
  else if (page === "users") content = <Access me={desk.me} notify={notify} />;
  else if (page === "rules")
    content = (
      <Rules
        admin={admin}
        current={desk.rules}
        mutate={mutate}
        notify={notify}
      />
    );
  else if (!desk)
    content = (
      <section className="signin">
        <h1>{productName}</h1>
        <h2>评审工作区</h2>
        <p className="muted">{pageError || "登录后管理待发版本和验收证据。"}</p>
        <div className="bar">
          <button className="btn primary" onClick={() => open("login")}>
            账号登录
          </button>
          <a href="/releases">查看发版记录</a>
        </div>
      </section>
    );
  else if (!r)
    content = (
      <section className="empty-state">
        <h1>没有待发版本</h1>
        <p className="muted">创建版本后，可添加待审的 PR 或 Issue。</p>
        {admin && (
          <button className="btn primary" onClick={create}>
            新建版本
          </button>
        )}
      </section>
    );
  else
    content = (
      <>
        <ReleaseHeader
          release={r}
          kind={page}
          onCreate={admin ? create : null}
          onUpload={() => open("upload")}
        />
        {page === "queue" ? (
          <div className="platform-grid queue-layout">
            <Queue key={r.id} {...queueProps} />
            <ItemInspector
              release={r}
              activeItem={item?.id}
              headingRef={itemHeading}
              onUpload={(x) => open("upload", x)}
              onEdit={(x) => open("edit", x)}
            />
          </div>
        ) : page === "evidence" ? (
          <Evidence
            release={r}
            activeEvidence={evidenceId}
            headingRef={reportHeading}
            onSelect={(id) => {
              setEvidenceId(id);
              setFocus({ target: "report" });
            }}
          />
        ) : (
          <>
            <div className="platform-grid">
              <Queue key={r.id} {...queueProps} preview />
              <aside
                className="platform-inspector"
                id="release-gate"
                aria-label="当前版本验收"
              >
                <Readiness
                  release={r}
                  admin={admin}
                  onUpload={() => open("batch")}
                  onApprove={() => open("approve")}
                  onVerify={verify}
                />
                <Evidence release={r} preview />
              </aside>
            </div>
          </>
        )}
      </>
    );
  return (
    <>
      <a className="skip" href="#main">
        跳到正文
      </a>
      <div className="platform">
        <div className="platform-main">
          <header className="top">
            <div className="top-inner">
              {" "}
              <aside id="workspace" className="workspace" aria-label="工作区">
                <Brand />
                <nav id="nav" ref={nav} aria-label="主导航">
                  {pages
                    .filter(
                      ([key]) =>
                        !loading &&
                        (key !== "users" || admin) &&
                        (desk || key === "overview" || key === "history"),
                    )
                    .map(([key, path, title, icon]) => (
                      <a
                        key={key}
                        href={where(path, hasVersion(key) ? r : null)}
                        aria-current={key === page ? "page" : undefined}
                      >
                        <svg
                          viewBox="0 0 24 24"
                          width="17"
                          height="17"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.65"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          aria-hidden="true"
                        >
                          <path d={icon} />
                        </svg>
                        <span>{title}</span>
                        {r && key === "queue" && (
                          <small className="nav-count">
                            {
                              r.items.filter(
                                (x) => x.lane === "pending" && isOpen(x),
                              ).length
                            }
                          </small>
                        )}
                      </a>
                    ))}
                </nav>
                <div id="workspace-footer">
                  {desk && <span className="workspace-role">评审工作区</span>}
                </div>
              </aside>
              <button
                ref={menuButton}
                type="button"
                id="menu"
                className="btn"
                onClick={() => setMenu(!menu)}
                aria-expanded={menu}
                aria-controls="workspace"
              >
                导航
              </button>
              <span id="breadcrumbs" className="breadcrumbs">
                <span>{productName}</span>
                <span className="crumb-split" aria-hidden="true">
                  /
                </span>
                <strong>{label}</strong>
              </span>
              <div id="batch-switch">
                {r && hasVersion(page) && (
                  <select
                    aria-label="切换待发版本"
                    value={String(r.id)}
                    onChange={(e) => {
                      const next = desk.releases.find(
                        (x) => String(x.id) === e.target.value,
                      );
                      if (next) selectVersion(next);
                    }}
                  >
                    {[...desk.releases].reverse().map((x) => (
                      <option key={x.id} value={x.id}>
                        {x.version}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <div id="auth">
                {desk && <span className="account-name">{desk.me.name}</span>}
                {!loading &&
                  (desk ? (
                    <button className="btn" onClick={logout}>
                      退出
                    </button>
                  ) : (
                    <button className="btn" onClick={() => open("login")}>
                      登录
                    </button>
                  ))}
              </div>
            </div>
          </header>
          <main id="main" tabIndex={-1}>
            <div
              id="message"
              role="status"
              aria-live="polite"
              hidden={!notice.text}
              data-error={notice.error}
            >
              {notice.text}
            </div>
            <div id="view" aria-busy={loading}>
              {content}
            </div>
          </main>
        </div>
      </div>
      {modal?.name === "login" && <Login close={close} refresh={refresh} />}
      {modal?.name === "create" && (
        <NewRelease
          close={close}
          mutate={mutate}
          onCreated={(x) => {
            if (x) selectVersion(x);
          }}
        />
      )}
      {r && modal?.name === "edit" && (
        <EditItem
          release={r}
          item={modal.item}
          close={close}
          mutate={mutate}
          onSaved={(k) => {
            setLane(k);
            setSearch("");
            setKind("all");
            setRepo("all");
            selectItem(null, k);
          }}
        />
      )}
      {r && ["upload", "batch"].includes(modal?.name) && (
        <Upload
          release={r}
          item={modal.item}
          batch={modal.name === "batch"}
          close={close}
          mutate={async (...args) => {
            await mutate(...args);
            setEvidenceId(null);
          }}
        />
      )}
      {r && modal?.name === "approve" && (
        <Approve release={r} close={close} mutate={mutate} />
      )}
    </>
  );
}
createRoot(document.getElementById("root")).render(<App />);
