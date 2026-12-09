import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { greetingIST, Icon, Modal, Spinner, timeAgo, useToast } from "../../components/ui";
import { API_BASE } from "../../api";
import {
  ActivityRow, can, Client, desk, DeskUser, fmtDate, getToken, OrderPage, OrderRow, overdue, PROD_LABEL, PROD_ORDER, Project,
  ROLE_LABEL, Stage, STAGE_KEY, STAGE_LABEL, STAGES,
} from "../api";
import { useDesk } from "../DeskApp";
import { Avatar, Empty, Pill, SlotPill, typeOf, useCountUp, useDebounced, useIndicator, DateInput, CalIcon } from "../components";

type View = { id: string; label: string; stages?: Stage[]; due?: string; mine?: boolean };

/** What "needs action" means depends on who is looking. */
function actionStages(role: string): Stage[] {
  if (role === "kam") return ["draft", "needs_info", "changes"];
  if (role === "writer") return ["scripting", "changes"];
  if (role === "production") return ["ready", "production"];
  return ["needs_info", "scripting", "changes", "ready"];
}

const SORTABLE: Record<string, string> = { title: "Order", client: "Client", stage: "Stage", due: "Due", updated: "Updated" };

/** Orders: every brief as one row, searched, filtered, sorted and paged on the server, with bulk actions. */
export default function Orders({ preset }: { preset?: "my" | "scripts" }) {
  const { me, catalog } = useDesk();
  const toast = useToast();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const views: View[] = useMemo(() => preset === "scripts" ? [
    { id: "all", label: "All scripts", stages: ["scripting", "review", "changes"] },
    { id: "writing", label: "Being written", stages: ["scripting"] },
    { id: "client", label: "With client", stages: ["review"] },
    { id: "rev", label: "Revisions", stages: ["changes"] },
    { id: "overdue", label: "Overdue", due: "overdue", stages: ["scripting", "review", "changes"] },
  ] : [
    { id: "all", label: "All briefs" },
    { id: "action", label: "Needs action", stages: actionStages(me.role) },
    { id: "client", label: "With client", stages: ["review", "changes"] },
    { id: "prod", label: "In production", stages: ["ready", "production"] },
    { id: "overdue", label: "Overdue", due: "overdue" },
    { id: "done", label: "Delivered", stages: ["delivered"] },
  ], [me.role, preset]);

  // URL holds the state, so views can be shared and Back works
  const get = (k: string, d = "") => sp.get(k) ?? d;
  const mine = preset === "my" ? true : get("mine") === "1";
  const viewId = get("view", preset === "my" ? "action" : "all");
  const view = views.find((v) => v.id === viewId) || views[0];
  const stage = get("stage");
  const [qIn, setQIn] = useState(get("q"));
  const q = useDebounced(qIn, 300);
  const set = useCallback((patch: Record<string, string>) => {
    const n = new URLSearchParams(sp);
    Object.entries(patch).forEach(([k, v]) => (v ? n.set(k, v) : n.delete(k)));
    if (!("page" in patch)) n.delete("page");
    setSp(n, { replace: true });
  }, [sp, setSp]);
  useEffect(() => { if (q !== get("q")) set({ q }); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const urlQ = sp.get("q") || "";
  useEffect(() => { if (urlQ !== q) setQIn(urlQ); }, [urlQ]); // eslint-disable-line react-hooks/exhaustive-deps
  const segRef = useRef<HTMLDivElement>(null);
  const segInd = useIndicator(segRef, "button.on", [view.id, stage]);

  const params = useMemo(() => {
    const p = new URLSearchParams();
    const stages = stage ? [stage] : view.stages || [];
    if (stages.length) p.set("stage", stages.join(","));
    if (view.due || get("due")) p.set("due", view.due || get("due"));
    ["q", "type", "client", "kam", "sort", "dir"].forEach((k) => get(k) && p.set(k, get(k)));
    if (mine) p.set("mine", "true");
    p.set("page", get("page", "1"));
    p.set("size", get("size", "50"));
    return p.toString();
  }, [sp, view, stage, mine]); // eslint-disable-line react-hooks/exhaustive-deps

  const [data, setData] = useState<OrderPage | null>(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const reload = () => setTick((x) => x + 1);
  useEffect(() => {
    let alive = true;
    setLoading(true); setErr("");
    desk.get<OrderPage>(`/orders?${params}`).then((d) => { if (alive) { setData(d); setLoading(false); } })
      .catch((e) => { if (alive) { setErr(e.message); setLoading(false); } });
    return () => { alive = false; };
  }, [params, tick]);

  // headline numbers: same filters as the list (search, type, client, manager, mine) but not the view or stage
  const kpiQs = useMemo(() => {
    const p = new URLSearchParams();
    ["q", "type", "client", "kam"].forEach((k) => get(k) && p.set(k, get(k)));
    if (mine) p.set("mine", "true");
    p.set("size", "1");
    return p.toString();
  }, [sp, mine]); // eslint-disable-line react-hooks/exhaustive-deps
  const [kpi, setKpi] = useState<Kpi | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all([desk.get<OrderPage>(`/orders?${kpiQs}`), desk.get<OrderPage>(`/orders?${kpiQs}&due=overdue`)])
      .then(([a, b]) => { if (alive) setKpi({ counts: a.counts, overdue: b.total }); }).catch(() => {});
    return () => { alive = false; };
  }, [kpiQs, tick]);

  const [week, setWeek] = useState<{ items: OrderRow[]; total: number } | null>(null);
  useEffect(() => {
    if (preset) return;
    let alive = true;
    const u = new URLSearchParams(kpiQs); u.set("due", "week"); u.set("sort", "due"); u.set("dir", "asc"); u.set("size", "5");
    desk.get<OrderPage>(`/orders?${u}`).then((d) => alive && setWeek({ items: d.items, total: d.total })).catch(() => alive && setWeek({ items: [], total: 0 }));
    return () => { alive = false; };
  }, [kpiQs, tick, preset]);

  const [clients, setClients] = useState<Client[]>([]);
  const [users, setUsers] = useState<DeskUser[]>([]);
  useEffect(() => { desk.get<Client[]>("/clients").then(setClients).catch(() => {}); desk.get<DeskUser[]>("/users").then(setUsers).catch(() => {}); }, []);
  const kams = users.filter((u) => (u.role === "admin" || u.role === "kam") && u.active);

  const [sel, setSel] = useState<Set<string>>(new Set());
  useEffect(() => { setSel(new Set()); }, [params]);
  const [peek, setPeek] = useState<OrderRow | null>(null);

  const page = Number(get("page", "1")), size = Number(get("size", "50"));
  const total = data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / size));
  const sort = get("sort", "updated"), dir = get("dir", sort === "updated" ? "desc" : "asc");
  const sortBy = (k: string) => set({ sort: k, dir: sort === k && dir === "asc" ? "desc" : sort === k ? "asc" : k === "updated" ? "desc" : "asc" });
  const filtersOn = !!(get("type") || get("client") || get("kam") || get("due") || stage || get("q"));
  const items = data?.items || [];
  const allOn = items.length > 0 && items.every((r) => sel.has(r.id));

  const exportCsv = async () => {
    try {
      const p = new URLSearchParams(params); p.delete("page"); p.delete("size");
      const r = await fetch(`${API_BASE}/api/desk/orders.csv?${p}`, { headers: { "X-Requested-With": "scriptwright", "X-Desk-Token": getToken() } });
      if (!r.ok) throw new Error("Export failed. Try again.");
      const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob()); a.download = "brief-desk-orders.csv"; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) { toast((e as Error).message, "error"); }
  };

  const counts = data?.counts || {};
  const title = preset === "my" ? "My work" : preset === "scripts" ? "Scripts" : `${greetingIST()}, ${me.name.split(" ")[0]}`;
  return (
    <>
      <div className="page-head ohead">
        <div className="grow">
          {preset ? <div className="eyebrow">{preset === "scripts" ? "Step 2 of 4 · Brief › Scripts › Client review › Production" : ROLE_LABEL[me.role]}</div> : (
            <ul className="ostats" aria-label="Today">
              <li><CalIcon />{new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata" })}</li>
              <li><Icon.inbox /><b>{kpi ? openCount(kpi).toLocaleString("en-IN") : "–"}</b> open orders</li>
              <li><Icon.clock /><b>{week ? week.total.toLocaleString("en-IN") : "–"}</b> due this week</li>
            </ul>
          )}
          <h1 className="ogreet">{title}{!preset && <span>{headline(kpi)}</span>}</h1>
          {preset === "scripts" && <p>Every brief whose scripts are being written, with the client, or in revision.</p>}
          {preset === "my" && <p>What's waiting on you right now, oldest first when you sort by due date.</p>}
        </div>
        <div className="row">
          {me.role !== "client" && <button className="btn" onClick={exportCsv}><Icon.download /> Export CSV</button>}
          {can(me, "briefs") && <Link className="btn primary" to="/desk/briefs/new"><Icon.plus /> New brief</Link>}
        </div>
      </div>

      {!preset && <Overview canBrief={can(me, "briefs")} catalog={catalog} role={me.role} qs={kpiQs} kpi={kpi} week={week} view={view.id} tick={tick} onPeek={setPeek}
        onView={(id) => set({ view: id === "all" || id === view.id ? "" : id, stage: "" })} onWeek={() => set({ view: "", stage: "", due: "week", sort: "due", dir: "asc" })} />}

      <section className="olist" aria-label="Order list">
      <div className="olist-bar">
        <div className="oseg" role="tablist" aria-label="Views" ref={segRef}>
          <span className="oseg-ind" style={segInd} aria-hidden />
          {views.map((v) => <button key={v.id} role="tab" aria-selected={view.id === v.id && !stage} className={view.id === v.id && !stage ? "on" : ""} onClick={() => set({ view: v.id === "all" ? "" : v.id, stage: "" })}>{v.label}</button>)}
        </div>
        {preset !== "my" && me.role !== "client" && <label className="omine"><input type="checkbox" role="switch" checked={mine} onChange={(e) => set({ mine: e.target.checked ? "1" : "" })} /><i aria-hidden /> Only mine</label>}
      </div>

      <div className="ofilters">
        <label className="search grow"><Icon.search /><input type="search" placeholder="Search order, brand, product or account manager" value={qIn} onChange={(e) => setQIn(e.target.value)} aria-label="Search orders" /></label>
        <select value={stage} onChange={(e) => set({ stage: e.target.value })} aria-label="Stage"><option value="">All stages</option>{STAGES.map((k) => <option key={k} value={k}>{STAGE_LABEL[k]} ({(counts[k] ?? 0).toLocaleString("en-IN")})</option>)}</select>
        <select value={get("type")} onChange={(e) => set({ type: e.target.value })} aria-label="Creative type"><option value="">All types</option>{catalog.types.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</select>
        <select value={get("client")} onChange={(e) => set({ client: e.target.value })} aria-label="Client"><option value="">All clients</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        {!mine && <select value={get("kam")} onChange={(e) => set({ kam: e.target.value })} aria-label="Account manager"><option value="">All account managers</option>{kams.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}
        {!view.due && <select value={get("due")} onChange={(e) => set({ due: e.target.value })} aria-label="Due date"><option value="">Any due date</option><option value="overdue">Overdue</option><option value="week">Due in 7 days</option><option value="none">No due date</option></select>}
        {filtersOn && <button className="btn ghost sm" onClick={() => { setQIn(""); set({ type: "", client: "", kam: "", due: "", stage: "", q: "" }); }}>Clear filters</button>}
      </div>

      {err ? <Empty title="Couldn't load orders">{err} <button className="btn sm" onClick={reload}>Try again</button></Empty> : (
        <div className={`otable ${loading ? "busy" : ""}`} aria-busy={loading}>
          <div className="oh" role="row">
            <span className="ock"><input type="checkbox" aria-label="Select all on this page" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(items.map((r) => r.id)))} /></span>
            {(["title", "stage"] as const).map((k) => <SortHead key={k} k={k} sort={sort} dir={dir} onSort={sortBy} className={k === "title" ? "oc-title" : "oc-stage"} />)}
            <span className="oc-prog">Progress</span>
            <span className="oc-kam">Account manager</span>
            <SortHead k="due" sort={sort} dir={dir} onSort={sortBy} className="oc-due" />
            <SortHead k="updated" sort={sort} dir={dir} onSort={sortBy} className="oc-upd" />
          </div>
          {!loading && items.length === 0 ? (
            <div className="oempty"><span className="oempty-ic" aria-hidden><Icon.inbox /></span>{filtersOn || view.id !== "all" ? <>No orders match. <button className="linkbtn" onClick={() => { setQIn(""); setSp(new URLSearchParams(), { replace: true }); }}>Show all orders</button></>
              : can(me, "briefs") ? <>No orders yet. <Link to="/desk/briefs/new">Create the first brief</Link></> : "No orders yet."}</div>
          ) : items.map((r, ri) => {
            const t = typeOf(catalog, r.creative_type);
            const tier = t?.tiers.find((x) => x.id === r.tier);
            const late = overdue(r.due_date) && r.stage !== "delivered";
            return (
              <div key={r.id} role="row" className={`or ${sel.has(r.id) ? "sel" : ""}`} style={{ "--i": Math.min(ri, 14) } as React.CSSProperties} onClick={() => setPeek(r)} tabIndex={0}
                   onKeyDown={(e) => { if (e.key === "Enter") nav(`/desk/p/${r.id}`); if (e.key === " ") { e.preventDefault(); setPeek(r); } }}>
                <span className="ock" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`Select ${r.title}`} checked={sel.has(r.id)} onChange={() => { const n = new Set(sel); n.has(r.id) ? n.delete(r.id) : n.add(r.id); setSel(n); }} /></span>
                <span className="oc-title"><Avatar name={r.client_name} /><span className="oc-tt"><Link to={`/desk/p/${r.id}`} className="otitle" tabIndex={-1} onClick={(e) => e.stopPropagation()}><b>{r.title}</b></Link><small>{r.client_name} · {t?.short || r.creative_type}{tier ? ` · ${tier.label}` : ""}</small></span></span>
                <span className="oc-stage"><Pill k={STAGE_KEY[r.stage]}>{STAGE_LABEL[r.stage]}</Pill>{r.revisions > 0 && <small className="muted"> {r.revisions} revision{r.revisions > 1 ? "s" : ""}</small>}</span>
                <span className="oc-prog">{r.total ? <><span className="omini"><i style={{ width: `${(r.n_delivered / r.total) * 100}%` }} className="d" /><i style={{ width: `${((r.n_approved - r.n_delivered) / r.total) * 100}%` }} className="a" /></span><small>{r.n_approved}/{r.total} approved</small></> : <small className="muted">Not submitted</small>}</span>
                <span className="oc-kam">{r.kam_name ? <><Avatar name={r.kam_name} small person />{r.kam_name}</> : <span className="muted">-</span>}</span>
                <span className={`oc-due ${late ? "late" : ""}`}>{r.due_date ? fmtDate(r.due_date) : <span className="muted">-</span>}{late && <small>Overdue</small>}</span>
                <span className="oc-upd muted">{timeAgo(r.updated_at)}</span>
              </div>
            );
          })}
          {loading && !items.length && Array.from({ length: 6 }).map((_, i) => <div key={i} className="or skel"><span /></div>)}
        </div>
      )}

      {data && total > 0 && (
        <div className="opager">
          <span className="opager-range">{((page - 1) * size + 1).toLocaleString("en-IN")}–{Math.min(page * size, total).toLocaleString("en-IN")} of {total.toLocaleString("en-IN")}</span>
          <select value={size} onChange={(e) => set({ size: e.target.value })} aria-label="Rows per page">{[25, 50, 100, 200].map((n) => <option key={n} value={n}>{n} per page</option>)}</select>
          <nav className="opages" aria-label="Pages">
            <button className="opg nav" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })} aria-label="Previous page"><Icon.back /></button>
            {pageList(page, pages).map((n, i) => n === 0 ? <span key={`g${i}`} className="opg gap" aria-hidden>…</span>
              : <button key={n} className={`opg ${n === page ? "on" : ""}`} aria-current={n === page ? "page" : undefined} onClick={() => set({ page: String(n) })}>{n.toLocaleString("en-IN")}</button>)}
            <button className="opg nav" disabled={page >= pages} onClick={() => set({ page: String(page + 1) })} aria-label="Next page"><Icon.arrow /></button>
          </nav>
        </div>
      )}
      </section>

      {sel.size > 0 && <BulkBar ids={[...sel]} kams={kams} onDone={() => { setSel(new Set()); reload(); }} onClear={() => setSel(new Set())} />}
      {peek && <QuickView row={peek} onClose={() => setPeek(null)} onChanged={reload} />}
    </>
  );
}

/** Plain-language next step for an order at this stage. */
const NEXT_STEP: Record<string, string> = {
  draft: "Finish the brief and submit it", needs_info: "Add the details the team asked for", scripting: "Write the scripts",
  review: "Waiting for the client to approve", changes: "Revise the scripts the client flagged", ready: "Assign it to production",
  production: "In production. Mark it delivered when it ships", delivered: "Delivered",
};

function dueLabel(d: string): { text: string; late: boolean } {
  if (!d) return { text: "No due date", late: false };
  const day = (x: Date) => Date.UTC(x.getFullYear(), x.getMonth(), x.getDate());
  const [y, m, dd] = d.split("-").map(Number);
  const diff = Math.round((Date.UTC(y, m - 1, dd) - day(new Date())) / 86400000);
  if (diff < 0) return { text: diff === -1 ? "Due yesterday" : `${-diff} days overdue`, late: true };
  if (diff === 0) return { text: "Due today", late: false };
  if (diff === 1) return { text: "Due tomorrow", late: false };
  return { text: `Due ${fmtDate(d)}`, late: false };
}

type Kpi = { counts: OrderPage["counts"]; overdue: number };

const openCount = (k: Kpi) => Object.entries(k.counts).reduce((a, [st, n]) => a + (st === "delivered" ? 0 : n || 0), 0);

/** The greeting's second line: the one thing worth knowing first. */
function headline(k: Kpi | null): string {
  if (!k) return "Here's your desk today.";
  if (k.overdue > 0) return `${k.overdue.toLocaleString("en-IN")} order${k.overdue === 1 ? " is" : "s are"} past due.`;
  if (openCount(k) === 0) return "Everything is delivered.";
  return "Here's your desk today.";
}

/** The top of Orders: the one order to open next, four numbers that open their views, and what's due this week. */
function Overview({ canBrief, catalog, role, qs, kpi, week, view, onView, onPeek, onWeek, tick }: {
  canBrief: boolean; catalog: { types: { id: string; label: string }[] }; role: string; qs: string; kpi: Kpi | null; week: { items: OrderRow[]; total: number } | null; view: string; onView: (id: string) => void; onPeek: (r: OrderRow) => void; onWeek: () => void; tick: number;
}) {
  const [next, setNext] = useState<{ row: OrderRow | null; total: number } | null>(null);
  useEffect(() => {
    let alive = true;
    const p = (extra: Record<string, string>) => { const u = new URLSearchParams(qs); Object.entries(extra).forEach(([k, v]) => u.set(k, v)); return u.toString(); };
    desk.get<OrderPage>(`/orders?${p({ stage: actionStages(role).join(","), sort: "due", dir: "asc", size: "1" })}`)
      .then((d) => alive && setNext({ row: d.items[0] || null, total: d.total })).catch(() => alive && setNext({ row: null, total: 0 }));
    return () => { alive = false; };
  }, [qs, role, tick]);

  const c = kpi?.counts || {};
  const sum = (...k: Stage[]) => k.reduce((a, x) => a + (c[x] || 0), 0);
  const fmt = (n: number) => (kpi ? n.toLocaleString("en-IN") : "–");
  const cards = [
    { id: "action", label: "Needs action", n: sum(...actionStages(role)), sub: "waiting on your team", icon: <Icon.inbox /> },
    { id: "client", label: "With client", n: sum("review", "changes"), sub: `${fmt(c.changes || 0)} asked for changes`, icon: <Icon.user /> },
    { id: "prod", label: "In production", n: sum("ready", "production"), sub: `${fmt(c.ready || 0)} ready to assign`, icon: <Icon.film /> },
    { id: "overdue", label: "Overdue", n: kpi?.overdue ?? 0, sub: "past the delivery date", icon: <Icon.clock />, bad: (kpi?.overdue ?? 0) > 0 },
  ];
  const r = next?.row;
  const open = kpi ? openCount(kpi) : 0;
  const due = r ? dueLabel(r.due_date) : null;
  return (
    <div className="oover">
      <section className="onext dtile" aria-label="Up next">
        <div className="dtile-top onext-hero">
          <div className="onext-top"><span>Up next</span>{next && next.total > 1 && <span className="onext-count">{next.total.toLocaleString("en-IN")} waiting</span>}</div>
          {!next ? <div className="onext-body"><span className="oskel" style={{ height: 28, width: "70%" }} /><span className="oskel" style={{ height: 16, width: "45%" }} /></div>
            : !r ? (
              <div className="onext-body onext-clear">
                <span className="onext-ok" aria-hidden><Icon.check /></span>
                <h2>Nothing is waiting on you.</h2>
                <p>New work shows up here the moment it reaches your step.</p>
              </div>
            ) : (
              <div className="onext-body">
                <div className="onext-who"><Avatar name={r.client_name} /><span>{r.client_name}<small>{catalog.types.find((t) => t.id === r.creative_type)?.label || r.creative_type}</small></span></div>
                <h2><Link to={`/desk/p/${r.id}`}>{r.title}</Link></h2>
                <p>{NEXT_STEP[r.stage] || STAGE_LABEL[r.stage]}</p>
              </div>
            )}
        </div>
        <div className="dtile-strip">
          {next && !r ? (<>
            <span className="dtile-t"><b>A clear desk</b><small>Start something new or browse every order.</small></span>
            <button className="btn ghost sm" onClick={() => onView("all")}>See all</button>
            {canBrief && <Link className="dtile-go" to="/desk/briefs/new" aria-label="New brief"><Icon.plus /></Link>}
          </>) : r ? (<>
            <span className={`onext-due ${due?.late ? "late" : ""}`}><Icon.clock />{due?.text}</span>
            <span className="grow" />
            <button className="btn ghost sm" onClick={() => onPeek(r)}>Quick look</button>
            <Link className="dtile-go" to={`/desk/p/${r.id}`} aria-label={`Open ${r.title}`}><Icon.arrow /></Link>
          </>) : <span className="oskel" style={{ height: 20, width: "50%", color: "var(--text)" }} />}
        </div>
      </section>

      <div className="okpis" role="group" aria-label="At a glance">
        {cards.map((k) => {
          const share = kpi && open > 0 ? Math.min(1, k.n / open) : 0;
          return (
            <button key={k.id} className={`okpi dtile ${k.bad ? "bad" : ""} ${view === k.id ? "on" : ""}`} aria-pressed={view === k.id} onClick={() => onView(k.id)}>
              <span className="dtile-top okpi-top">
                <span className="okpi-ic">{k.icon}</span>
                <b className="okpi-n">{kpi ? <CountUp n={k.n} /> : "–"}</b>
                <svg className="okpi-ring" viewBox="0 0 36 36" aria-hidden><circle cx="18" cy="18" r="15" /><circle cx="18" cy="18" r="15" className="on" style={{ strokeDasharray: `${share * 94.25} 94.25` }} /></svg>
              </span>
              <span className="dtile-strip"><span className="dtile-t"><b>{k.label}</b><small>{k.sub}</small></span><span className="dtile-go" aria-hidden><Icon.arrow /></span></span>
            </button>
          );
        })}
      </div>

      <section className="oweek dtile" aria-label="Due this week">
        <div className="dtile-top oweek-top">
          {!week ? <div className="oweek-list">{[0, 1, 2].map((i) => <span key={i} className="oskel" style={{ height: 44 }} />)}</div>
            : week.items.length === 0 ? <div className="oweek-empty"><span aria-hidden><Icon.check /></span><b>A clear week</b>Nothing is due in the next seven days.</div> : (
              <ul className="oweek-list">
                {week.items.map((w) => {
                  const [y, m, d] = w.due_date.split("-").map(Number);
                  const dt = new Date(y, m - 1, d);
                  return (
                    <li key={w.id}>
                      <span className="oweek-date"><b>{d}</b><small>{dt.toLocaleDateString("en-IN", { weekday: "short" })}</small></span>
                      <span className="oweek-t"><Link to={`/desk/p/${w.id}`}>{w.title}</Link><small>{w.client_name}</small></span>
                      <Pill k={STAGE_KEY[w.stage]}>{STAGE_LABEL[w.stage]}</Pill>
                    </li>
                  );
                })}
              </ul>
            )}
        </div>
        <div className="dtile-strip">
          <span className="dtile-t"><b>Due this week</b><small>{week ? `${week.total.toLocaleString("en-IN")} order${week.total === 1 ? "" : "s"} in the next 7 days` : "Loading"}</small></span>
          {week && week.total > 0 && <button className="dtile-go" onClick={onWeek} aria-label={`See all ${week.total} due this week`}><Icon.arrow /></button>}
        </div>
      </section>
    </div>
  );
}

/** Page numbers to show: first, last, and two either side of the current one; 0 marks a gap. */
function pageList(p: number, n: number): number[] {
  const out: number[] = [];
  for (let i = 1; i <= n; i++) {
    if (i === 1 || i === n || Math.abs(i - p) <= 1 || (p <= 3 && i <= 4) || (p >= n - 2 && i >= n - 3)) out.push(i);
    else if (out[out.length - 1] !== 0) out.push(0);
  }
  return out;
}

function CountUp({ n }: { n: number }) {
  return <>{useCountUp(n).toLocaleString("en-IN")}</>;
}

function SortHead({ k, sort, dir, onSort, className }: { k: string; sort: string; dir: string; onSort: (k: string) => void; className: string }) {
  const on = sort === k;
  return (
    <button className={`osort ${className} ${on ? "on" : ""}`} onClick={() => onSort(k)} aria-sort={on ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      {SORTABLE[k]}{on ? <span aria-hidden>{dir === "asc" ? " ↑" : " ↓"}</span> : <span className="faint"><Icon.sort /></span>}
    </button>
  );
}

type BulkAction = "set_due" | "set_kam" | "production" | "submit" | "duplicate" | "delete";

function BulkBar({ ids, kams, onDone, onClear }: { ids: string[]; kams: DeskUser[]; onDone: () => void; onClear: () => void }) {
  const { me } = useDesk();
  const toast = useToast();
  const [act, setAct] = useState<BulkAction | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const run = async (action: BulkAction, v = "") => {
    setBusy(true);
    try {
      const r = await desk.post<{ done: string[]; skipped: { id: string; reason: string }[] }>("/orders/bulk", { ids, action, value: v });
      const reasons = [...new Set(r.skipped.map((x) => x.reason))].slice(0, 2).join("; ");
      toast(r.skipped.length ? `${r.done.length} done, ${r.skipped.length} skipped (${reasons})` : `Done for ${r.done.length} order${r.done.length > 1 ? "s" : ""}`, r.done.length ? "ok" : "error");
      setAct(null); setValue(""); onDone();
    } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  const titles: Record<BulkAction, string> = { set_due: "Set the delivery date", set_kam: "Hand to an account manager", production: "Move production stage", submit: "Submit briefs", duplicate: "Duplicate", delete: "Delete" };
  return createPortal(
    <>
      <div className="obulk" role="toolbar" aria-label="Bulk actions">
        <b>{ids.length} selected</b>
        {can(me, "briefs") && <button className="btn sm" onClick={() => setAct("set_due")}><Icon.clock /> Due date</button>}
        {can(me, "people") && <button className="btn sm" onClick={() => setAct("set_kam")}><Icon.user /> Account manager</button>}
        {can(me, "production") && <button className="btn sm" onClick={() => setAct("production")}><Icon.board /> Production stage</button>}
        {can(me, "briefs") && <button className="btn sm" onClick={() => run("submit")} disabled={busy}><Icon.share /> Submit</button>}
        {can(me, "briefs") && <button className="btn sm" onClick={() => run("duplicate")} disabled={busy}><Icon.copy /> Duplicate</button>}
        {can(me, "briefs") && <button className="btn sm danger" onClick={() => setAct("delete")}><Icon.trash /> Delete</button>}
        <button className="btn sm ghost" onClick={onClear} aria-label="Clear selection"><Icon.close /></button>
        {busy && <Spinner />}
      </div>
      {act && <Modal title={`${titles[act]} · ${ids.length} order${ids.length > 1 ? "s" : ""}`} onClose={() => setAct(null)}
        actions={<><button className="btn ghost" onClick={() => setAct(null)}>Cancel</button>
          <button className={`btn ${act === "delete" ? "danger" : "primary"}`} disabled={busy || (act !== "delete" && act !== "set_due" && !value)} onClick={() => run(act, value)}>{busy ? <Spinner /> : act === "delete" ? "Delete" : "Apply"}</button></>}>
        {act === "set_due" && <><p className="muted">Applies to each order and to its creatives still in production. Leave empty to clear the date.</p><DateInput value={value} onChange={(v) => setValue(v)} aria-label="Delivery date" /></>}
        {act === "set_kam" && <select value={value} onChange={(e) => setValue(e.target.value)} autoFocus aria-label="Account manager"><option value="">Choose…</option>{kams.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>}
        {act === "production" && <><p className="muted">Only approved creatives move. "Delivered" needs a delivery link on the creative.</p><select value={value} onChange={(e) => setValue(e.target.value)} autoFocus aria-label="Production stage"><option value="">Choose…</option>{PROD_ORDER.map((s) => <option key={s} value={s}>{PROD_LABEL[s]}</option>)}</select></>}
        {act === "delete" && <p className="muted">Orders are removed for everyone. {me.role === "admin" ? "" : "You can delete only your own drafts; others are skipped."}</p>}
      </Modal>}
    </>, document.body
  );
}

/** Side panel: the order at a glance, without leaving the list. */
function QuickView({ row, onClose, onChanged }: { row: OrderRow; onClose: () => void; onChanged: () => void }) {
  const { catalog, me } = useDesk();
  const toast = useToast();
  const [p, setP] = useState<Project | null>(null);
  const [acts, setActs] = useState<ActivityRow[]>([]);
  const [due, setDue] = useState(row.due_date);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    desk.get<Project>(`/projects/${row.id}`).then(setP).catch((e) => toast(e.message, "error"));
    desk.get<ActivityRow[]>(`/activity?project=${row.id}&limit=6`).then(setActs).catch(() => {});
    ref.current?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc); return () => window.removeEventListener("keydown", esc);
  }, [row.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const t = typeOf(catalog, row.creative_type);
  const b = p?.brief || {};
  const facts: [string, unknown][] = [["Product", b.product_name], ["Platform", b.platforms], ["Format", b.sizes === "Custom size" && b.custom_size ? `Custom: ${b.custom_size}` : b.sizes], ["Duration", b.duration_sec ? `${b.duration_sec}s` : ""], ["Language", b.language], ["Approver", b.approver]];
  const saveDue = async () => {
    try { await desk.post("/orders/bulk", { ids: [row.id], action: "set_due", value: due }); toast("Delivery date saved", "ok"); onChanged(); } catch (e) { toast((e as Error).message, "error"); }
  };
  return createPortal(
    <div className="odrawer-wrap desk-vars" onClick={onClose}>
      <aside className="odrawer" ref={ref} tabIndex={-1} role="dialog" aria-label={row.title} onClick={(e) => e.stopPropagation()}>
        <div className="sec-row"><div><div className="eyebrow">{row.client_name} · {t?.label}</div><h2>{row.title}</h2></div><button className="btn ghost icon" onClick={onClose} aria-label="Close"><Icon.close /></button></div>
        <div className="row" style={{ margin: "10px 0 16px" }}><Pill k={STAGE_KEY[row.stage]}>{STAGE_LABEL[row.stage]}</Pill>{row.kam_name && <span className="chip-meta"><Icon.user /> {row.kam_name}</span>}<span className="chip-meta">Updated {timeAgo(row.updated_at)}</span></div>
        {!p ? <Spinner /> : (<>
          {p.slots.length > 0 && <div className="qv-sec"><h4>Creatives</h4><ul className="qv-slots">{p.slots.map((s) => <li key={s.id}><span className="grow">{s.title}</span><SlotPill s={s} /></li>)}</ul></div>}
          {p.missing.length > 0 && (p.status === "draft" || p.status === "needs_info") && <div className="qv-sec"><h4>Still missing ({p.missing.length})</h4><p className="small muted">{p.missing.slice(0, 6).map((m) => m.label).join(", ")}{p.missing.length > 6 ? "…" : ""}</p></div>}
          <div className="qv-sec"><h4>Brief</h4><dl className="qv-facts">{facts.filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl></div>
          {can(me, "briefs") && <div className="qv-sec"><h4>Delivery date</h4><div className="row" style={{ flexWrap: "nowrap" }}><DateInput value={due} onChange={(v) => setDue(v)} aria-label="Delivery date" />{due !== row.due_date && <button className="btn sm primary" onClick={saveDue}>Save</button>}</div></div>}
          {acts.length > 0 && <div className="qv-sec"><h4>Latest activity</h4><ul className="activity small">{acts.map((a, i) => <li key={i}><b>{a.who}</b> {a.text}<time>{timeAgo(a.at)}</time></li>)}</ul></div>}
        </>)}
        <Link className="btn primary block" to={`/desk/p/${row.id}`} style={{ marginTop: 18 }}>Open order <Icon.arrow /></Link>
      </aside>
    </div>, document.body
  );
}
