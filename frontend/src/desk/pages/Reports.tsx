import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Icon, PageSkeleton } from "../../components/ui";
import { desk, Stage, STAGE_KEY, STAGE_LABEL, STAGES } from "../api";
import { useDesk } from "../DeskApp";
import { Empty, typeOf } from "../components";

interface Group { k: string; n: number; approved: number; delivered: number; revisions: number }
interface Report {
  since: string; days: number; stages: Partial<Record<Stage, number>>;
  per_day: Record<"requested" | "approved" | "delivered", { d: string; n: number }[]>;
  by_client: Group[]; by_type: Group[]; by_kam: Group[];
  approval_days: { count: number; median: number | null; p90: number | null };
}

const SERIES = [["requested", "Requested", "var(--line-3)"], ["approved", "Approved", "var(--chart-mid)"], ["delivered", "Delivered", "var(--good-fill)"]] as const;

/** Monday of the week a date falls in (ISO date string). */
function weekOf(d: string) { const x = new Date(d + "T00:00:00"); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.toISOString().slice(0, 10); }

export default function Reports() {
  const { catalog } = useDesk();
  const [days, setDays] = useState(90);
  const [r, setR] = useState<Report | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { setR(null); setErr(""); desk.get<Report>(`/reports?days=${days}`).then(setR).catch((e) => setErr(e.message)); }, [days]);
  if (err) return <Empty title="Couldn't load reports">{err}</Empty>;
  if (!r) return <PageSkeleton />;

  const sum = (k: keyof Report["per_day"]) => r.per_day[k].reduce((a, x) => a + x.n, 0);
  const weeks = new Map<string, Record<string, number>>();
  for (let d = new Date(r.since + "T00:00:00"); d <= new Date(); d.setDate(d.getDate() + 7)) weeks.set(weekOf(d.toISOString().slice(0, 10)), {});
  (["requested", "approved", "delivered"] as const).forEach((k) => r.per_day[k].forEach(({ d, n }) => { const w = weekOf(d); const o = weeks.get(w) || {}; o[k] = (o[k] || 0) + n; weeks.set(w, o); }));
  const rows = [...weeks.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-26);
  const max = Math.max(1, ...rows.flatMap(([, o]) => SERIES.map(([k]) => o[k] || 0)));
  const approved = sum("approved");
  const withRevisions = r.by_type.reduce((a, g) => a + (g.revisions > 0 ? g.revisions : 0), 0);
  const pipeline = STAGES.map((k) => [k, r.stages[k] || 0] as const);
  const open = pipeline.reduce((a, [, n]) => a + n, 0);
  const empty = sum("requested") === 0 && open === 0;

  return (
    <>
      <div className="page-head"><div className="grow"><div className="eyebrow">Insights</div><h1>Reports</h1>
        <p>Counted from orders, not estimated. Requested = briefs created, approved = first script approved, delivered = every creative delivered.</p></div>
        <div className="seg-mini" role="radiogroup" aria-label="Period">{[30, 90, 180, 365].map((d) => <button key={d} role="radio" aria-checked={days === d} className={days === d ? "on" : ""} onClick={() => setDays(d)}>{d === 365 ? "1 year" : `${d} days`}</button>)}</div>
      </div>
      {empty ? <Empty title="Nothing to report yet">Reports fill in as briefs are created and scripts approved.</Empty> : (<>
        <div className="rkpis">
          <div className="card rkpi"><span>Requested</span><b>{sum("requested").toLocaleString("en-IN")}</b><small>briefs created in the last {days} days</small></div>
          <div className="card rkpi"><span>Approved</span><b>{approved.toLocaleString("en-IN")}</b><small>orders with an approved script</small></div>
          <div className="card rkpi"><span>Delivered</span><b>{sum("delivered").toLocaleString("en-IN")}</b><small>orders fully delivered</small></div>
          <div className="card rkpi"><span>Brief to approval</span><b>{r.approval_days.median ?? "-"}<em>{r.approval_days.median != null ? " days" : ""}</em></b><small>{r.approval_days.count ? `median of ${r.approval_days.count}; 9 in 10 within ${r.approval_days.p90} days` : "no approvals in this period"}</small></div>
          <div className="card rkpi"><span>Revision requests</span><b>{withRevisions.toLocaleString("en-IN")}</b><small>times a client asked for changes</small></div>
        </div>

        <section className="card" style={{ marginTop: 14 }}>
          <div className="sec-row"><h2>Week by week</h2><div className="rlegend">{SERIES.map(([k, l, c]) => <span key={k}><i style={{ background: c }} />{l}</span>)}</div></div>
          <div className="rbars" role="img" aria-label={`Weekly requested, approved and delivered orders since ${r.since}`}>
            {rows.map(([w, o]) => (
              <div key={w} className="rweek" title={`Week of ${w}: ${SERIES.map(([k, l]) => `${l} ${o[k] || 0}`).join(", ")}`}>
                <div className="rcols">{SERIES.map(([k, , c]) => <i key={k} style={{ height: `${((o[k] || 0) / max) * 100}%`, background: c }} />)}</div>
                <small>{new Date(w + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</small>
              </div>
            ))}
          </div>
          <details className="rtable"><summary>Show as a table</summary>
            <table><thead><tr><th>Week of</th>{SERIES.map(([k, l]) => <th key={k}>{l}</th>)}</tr></thead>
              <tbody>{rows.map(([w, o]) => <tr key={w}><td>{w}</td>{SERIES.map(([k]) => <td key={k}>{o[k] || 0}</td>)}</tr>)}</tbody></table>
          </details>
        </section>

        <section className="card" style={{ marginTop: 14 }}>
          <div className="sec-row"><h2>Where every order is now</h2><span className="small muted">{open.toLocaleString("en-IN")} orders</span></div>
          <div className="rpipe">{pipeline.filter(([, n]) => n).map(([k, n]) => <i key={k} className={`s-${STAGE_KEY[k]}`} style={{ flex: n }} title={`${STAGE_LABEL[k]}: ${n}`} />)}</div>
          <ul className="rpipe-legend">{pipeline.map(([k, n]) => <li key={k} className={`s-${STAGE_KEY[k]}`}><i />{STAGE_LABEL[k]} <b>{n.toLocaleString("en-IN")}</b></li>)}</ul>
        </section>

        <div className="grid3" style={{ marginTop: 14 }}>
          <GroupTable title="By client" rows={r.by_client} />
          <GroupTable title="By creative type" rows={r.by_type.map((g) => ({ ...g, k: typeOf(catalog, g.k)?.label || g.k }))} />
          <GroupTable title="By account manager" rows={r.by_kam} />
        </div>
      </>)}
    </>
  );
}

function GroupTable({ title, rows }: { title: string; rows: Group[] }) {
  const max = Math.max(1, ...rows.map((g) => g.n));
  return (
    <section className="card rgroup">
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="muted small">No orders in this period.</p> : (
        <table>
          <thead><tr><th>Name</th><th>Orders</th><th>Approved</th><th>Delivered</th></tr></thead>
          <tbody>{rows.map((g) => (
            <tr key={g.k || "none"}><td><span className="rname">{g.k || <span className="muted">Not set</span>}</span><span className="rbar"><i style={{ width: `${(g.n / max) * 100}%` }} /></span></td>
              <td>{g.n}</td><td>{g.approved}</td><td>{g.delivered}</td></tr>))}</tbody>
        </table>
      )}
    </section>
  );
}

export function ActivityPage() {
  const [items, setItems] = useState<import("../api").ActivityRow[] | null>(null);
  const [q, setQ] = useState("");
  const [more, setMore] = useState(true);
  const load = (before = "", query = q) => desk.get<import("../api").ActivityRow[]>(`/activity?limit=60&q=${encodeURIComponent(query)}${before ? `&before=${encodeURIComponent(before)}` : ""}`)
    .then((r) => { setItems((cur) => (before ? [...(cur || []), ...r] : r)); setMore(r.length === 60); });
  useEffect(() => { const t = setTimeout(() => load("", q), 250); return () => clearTimeout(t); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const byDay = new Map<string, import("../api").ActivityRow[]>();
  (items || []).forEach((a) => { const d = new Date(a.at).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" }); byDay.set(d, [...(byDay.get(d) || []), a]); });
  return (
    <>
      <div className="page-head"><div className="grow"><div className="eyebrow">Admin</div><h1>Activity</h1><p>Everything that happened on every order, newest first.</p></div></div>
      <label className="search" style={{ maxWidth: 460, marginBottom: 14 }}><Icon.search /><input type="search" placeholder="Search by order, person or action" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search activity" /></label>
      {!items ? <PageSkeleton /> : items.length === 0 ? <Empty title={q ? "No matches" : "No activity yet"}>{q ? "Try a client, order or person's name." : "Actions on orders appear here as they happen."}</Empty> : (
        <div className="card afeed">
          {[...byDay.entries()].map(([d, list], di) => (
            <section className="aday" key={d}><h4>{d}</h4><ol className="tl">{list.map((a, i) => (
              <li key={i} className={di === 0 && i === 0 ? "first" : ""}>
                <time dateTime={a.at}>{new Date(a.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}</time>
                <span className="tl-node" aria-hidden />
                <span className="tl-body"><span><b>{a.who}</b> {a.text}</span><Link to={`/desk/p/${a.project_id}`}>{a.title}</Link></span>
              </li>))}</ol></section>
          ))}
          {more && <button className="btn block" onClick={() => load(items[items.length - 1].at)}>Load older activity</button>}
        </div>
      )}
    </>
  );
}
