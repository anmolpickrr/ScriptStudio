import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { greetingIST, Icon, PageSkeleton, timeAgo } from "../../components/ui";
import { desk, fmtDate, overdue, Project, PROJECT_LABEL } from "../api";
import { useDesk } from "../DeskApp";
import { Empty, Pill, StageBar, Stat, typeOf } from "../components";

type Filter = "all" | "draft" | "needs_info" | "scripting" | "client_review" | "changes" | "ready" | "production" | "delivered";

const match: Record<Filter, (p: Project) => boolean> = {
  all: () => true,
  draft: (p) => p.status === "draft",
  needs_info: (p) => p.status === "needs_info",
  scripting: (p) => p.status !== "draft" && p.summary.scripting > 0,
  client_review: (p) => p.summary.client_review > 0,
  changes: (p) => p.summary.changes_requested > 0,
  ready: (p) => p.summary.approved - p.summary.in_production - p.summary.delivered > 0,
  production: (p) => p.summary.in_production > 0,
  delivered: (p) => p.status === "delivered",
};

export default function Overview() {
  const { me, catalog } = useDesk();
  const nav = useNavigate();
  const [items, setItems] = useState<Project[] | null>(null);
  const [err, setErr] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [q, setQ] = useState("");
  const [mine, setMine] = useState(me.role === "kam");
  useEffect(() => { desk.get<Project[]>("/projects").then(setItems).catch((e) => setErr(e.message)); }, []);

  const base = useMemo(() => (items || []).filter((p) => !mine || p.kam_id === me.id), [items, mine, me.id]);
  const sum = (k: keyof Project["summary"]) => base.filter((p) => p.status !== "draft").reduce((a, p) => a + (p.summary[k] as number), 0);
  const ready = base.reduce((a, p) => a + Math.max(0, p.summary.approved - p.summary.in_production - p.summary.delivered), 0);
  const shown = base.filter(match[filter]).filter((p) => !q || `${p.title} ${p.client_name} ${p.kam_name}`.toLowerCase().includes(q.toLowerCase()));

  if (err) return <Empty title="Couldn't load projects">{err}</Empty>;
  if (!items) return <PageSkeleton />;
  const f = (k: Filter) => ({ onClick: () => setFilter(filter === k ? "all" : k), active: filter === k });
  return (
    <>
      <div className="page-head">
        <div className="grow">
          <div className="eyebrow">{me.role === "admin" ? "Creative Admin" : "Sales / KAM"} · Brief Desk</div>
          <h1>{greetingIST()}, {me.name.split(" ")[0]}</h1>
          <p>{me.role === "admin" ? "Briefs coming in, scripts waiting on clients, and what's ready for your team." : "Your briefs, what the client still owes, and where every script stands."}</p>
        </div>
        <div className="row">
          {me.role === "admin" && <Link className="btn" to="/desk/production"><Icon.board /> Production bucket{ready ? <span className="badge count">{ready}</span> : null}</Link>}
          <Link className="btn primary" to="/desk/briefs/new"><Icon.plus /> New brief</Link>
        </div>
      </div>

      <div className="dstats">
        <Stat k="draft" n={base.filter(match.draft).length} label="Briefs in draft" {...f("draft")} />
        <Stat k="needs_info" n={base.filter(match.needs_info).length} label="Needs info from KAM" {...f("needs_info")} />
        <Stat k="scripting" n={sum("scripting")} label="Awaiting scripts" {...f("scripting")} />
        <Stat k="client_review" n={sum("client_review")} label="Pending client approval" {...f("client_review")} />
        <Stat k="changes_requested" n={sum("changes_requested")} label="Revisions required" {...f("changes")} />
        <Stat k="p_ready" n={ready} label="Ready for production" {...f("ready")} />
        <Stat k="p_in" n={sum("in_production")} label="In production" {...f("production")} />
        <Stat k="p_delivered" n={sum("delivered")} label="Delivered" {...f("delivered")} />
      </div>

      <div className="toolbar">
        <div className="searchbox"><Icon.search /><input type="search" placeholder="Search brand, project or KAM" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search projects" /></div>
        <div className="seg-mini">
          <button className={mine ? "" : "on"} onClick={() => setMine(false)}>All projects</button>
          <button className={mine ? "on" : ""} onClick={() => setMine(true)}>{me.role === "kam" ? "My clients" : "Mine"}</button>
        </div>
        {filter !== "all" && <button className="btn ghost sm" onClick={() => setFilter("all")}>Clear filter ×</button>}
      </div>

      {shown.length === 0 ? (
        <Empty title={items.length ? "Nothing here" : "No briefs yet"}>
          <p>{items.length ? "No projects match this view." : "Start with a client brief. The form adapts to the creative type."}</p>
          {!items.length && <Link className="btn primary" to="/desk/briefs/new"><Icon.plus /> New brief</Link>}
        </Empty>
      ) : (
        <div className="ptable card" role="table" aria-label="Projects">
          <div className="dph" role="row"><span>Project</span><span>Type</span><span>Stage</span><span>Progress</span><span>Due</span><span>Updated</span></div>
          {shown.map((p) => {
            const t = typeOf(catalog, p.creative_type);
            const s = p.summary;
            return (
              <button key={p.id} className="dpr" role="row" onClick={() => nav(`/desk/p/${p.id}`)}>
                <span className="pr-main"><b>{p.client_name}</b><small>{p.title}{p.kam_name ? ` · KAM ${p.kam_name}` : ""}</small></span>
                <span><span className="chip-meta">{p.quantity} × {t.short}</span></span>
                <span>{p.status === "draft" ? <Pill k="draft">{s.missing ? `Draft · ${s.missing} missing` : "Draft · ready to submit"}</Pill>
                  : p.status === "needs_info" ? <Pill k="needs_info">Needs info</Pill>
                  : p.status === "delivered" ? <Pill k="p_delivered">Delivered</Pill>
                  : s.changes_requested ? <Pill k="changes_requested">{s.changes_requested} revision{s.changes_requested > 1 ? "s" : ""}</Pill>
                  : s.client_review ? <Pill k="client_review">{s.client_review} with client</Pill>
                  : s.scripting ? <Pill k="scripting">{s.scripting} to script</Pill>
                  : <Pill k="p_in">{PROJECT_LABEL[p.status]}</Pill>}</span>
                <span className="pr-prog"><StageBar s={s} /><small>{s.approved}/{s.total || p.quantity} approved · {s.delivered} delivered</small></span>
                <span className={overdue(p.due_date) && p.status !== "delivered" ? "late" : ""}>{fmtDate(p.due_date) || "—"}</span>
                <span className="muted small">{timeAgo(p.updated_at)}</span>
              </button>
            );
          })}
        </div>
      )}
    </>
  );
}
