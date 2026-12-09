import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Icon, Modal, PageSkeleton, Spinner, timeAgo, useToast } from "../../components/ui";
import { desk, fmtDate, overdue, PROD_LABEL, PROD_ORDER, ProdStatus, Project, Slot, TeamMember, can, OrderPage } from "../api";
import { useDesk } from "../DeskApp";
import { BriefView, Empty, OptionDoc, Pill, typeOf, DateInput } from "../components";

/** Production controls for one approved deliverable: who, when, status and the delivery link. */
export function ProdEditor({ p, slot, onSaved, team: teamIn }: { p: Project; slot: Slot; onSaved: (p: Project) => void; team?: TeamMember[] }) {
  const toast = useToast();
  const { catalog, me } = useDesk();
  const readOnly = !can(me, "production");
  const [team, setTeam] = useState<TeamMember[]>(teamIn || []);
  useEffect(() => { if (!teamIn) desk.get<TeamMember[]>("/team").then(setTeam).catch(() => {}); }, [teamIn]);
  const pr = slot.production!;
  const [f, setF] = useState({ status: pr.status, assignees: pr.assignees || [], due: pr.due || "", delivery_link: pr.delivery_link || "", notes: pr.notes || "" });
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const dirty = JSON.stringify(f) !== JSON.stringify({ status: pr.status, assignees: pr.assignees || [], due: pr.due || "", delivery_link: pr.delivery_link || "", notes: pr.notes || "" });
  const save = async () => {
    setBusy(true);
    try { onSaved(await desk.put<Project>(`/projects/${p.id}/slots/${slot.id}/production`, f)); toast("Saved", "ok"); }
    catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  const o = slot.options.find((x) => x.id === slot.approved_option);
  const t = typeOf(catalog, p.creative_type);
  const active = team.filter((m) => m.active || f.assignees.includes(m.id));
  return (
    <div className="card prodrow">
      <div className="sec-row" style={{ flexWrap: "wrap", gap: 8 }}>
        <div className="row"><b style={{ fontSize: 15 }}>{slot.title}</b><Pill k={`p_${pr.status}`}>{PROD_LABEL[pr.status]}</Pill>{o && <span className="small muted">{o.label}, version {o.version}{o.title ? ` · ${o.title}` : ""}</span>}</div>
        <button className="btn ghost sm" onClick={() => setOpen(true)}><Icon.doc /> View script</button>
      </div>
      <fieldset className="prodgrid" disabled={readOnly} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <label className="field"><span className="label">Status</span>
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as ProdStatus })}>{PROD_ORDER.map((s) => <option key={s} value={s}>{PROD_LABEL[s]}</option>)}</select></label>
        <div className="field"><span className="label">Assigned to</span>
          {active.length === 0 ? <p className="hint">No one on the team yet. Add designers and editors on the People page.</p> : (
            <div className="optgrid">{active.map((m) => <label key={m.id} className={`dopt ${f.assignees.includes(m.id) ? "on" : ""}`}><input type="checkbox" checked={f.assignees.includes(m.id)} onChange={() => setF({ ...f, assignees: f.assignees.includes(m.id) ? f.assignees.filter((x) => x !== m.id) : [...f.assignees, m.id] })} />{m.name}<small>{m.skill}</small></label>)}</div>)}
        </div>
        <label className="field"><span className="label">Due</span><DateInput value={f.due} onChange={(v) => setF({ ...f, due: v })} /></label>
        <label className="field"><span className="label">Delivery link {f.status === "delivered" && <span className="req">*</span>}</span><input type="url" value={f.delivery_link} placeholder="Link to the Drive folder or file" onChange={(e) => setF({ ...f, delivery_link: e.target.value })} /></label>
        <label className="field wide"><span className="label">Notes <em>team only</em></span><input type="text" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
      </fieldset>
      {dirty && !readOnly && <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}><button className="btn primary sm" onClick={save} disabled={busy}>{busy ? <Spinner /> : <Icon.save />} Save</button></div>}
      {open && o && <Modal wide title={`${p.client?.name || p.client_name} · ${slot.title}`} onClose={() => setOpen(false)} actions={<button className="btn" onClick={() => setOpen(false)}>Close</button>}>
        <div className="grid2 top"><div><h3 className="sec-h">Approved script</h3><OptionDoc o={o} sceneLabel={t.scene_label} showInternal /></div><div><h3 className="sec-h">Brief</h3><BriefView cat={catalog} p={p} compact /></div></div>
      </Modal>}
    </div>
  );
}

interface Card { p: Project; s: Slot }

export default function ProductionBoard() {
  const { catalog } = useDesk();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [who, setWho] = useState("");
  const [open, setOpen] = useState<Card | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [q, setQ] = useState("");
  const [mode, setMode] = useState<"board" | "list">(() => (localStorage.getItem("desk:prodview") as "board" | "list") || "list");
  useEffect(() => { localStorage.setItem("desk:prodview", mode); }, [mode]);
  const [counts, setCounts] = useState<OrderPage["counts"]>({});
  useEffect(() => {
    desk.get<Project[]>(`/projects?stages=ready,production${showDone ? ",delivered" : ""}&limit=500`).then(setProjects);
  }, [showDone]);
  useEffect(() => { desk.get<TeamMember[]>("/team").then(setTeam); desk.get<OrderPage>("/orders?size=1").then((d) => setCounts(d.counts)).catch(() => {}); }, []);
  const cards = useMemo(() => (projects || []).flatMap((p) => p.slots.filter((s) => s.status === "approved" && s.production).map((s) => ({ p, s })))
    .filter((c) => !who || (who === "none" ? !c.s.production!.assignees?.length : c.s.production!.assignees?.includes(who)))
    .filter((c) => { const ql = q.trim().toLowerCase(); return !ql || `${c.p.client_name} ${c.p.title} ${c.s.title}`.toLowerCase().includes(ql); }), [projects, who, q]);
  if (!projects) return <PageSkeleton />;
  const pending = counts.review || 0;
  const revisions = counts.changes || 0;
  const names = Object.fromEntries(team.map((m) => [m.id, m.name]));
  const cols = PROD_ORDER.filter((c) => showDone || c !== "delivered");
  const replace = (np: Project) => { setProjects((ps) => ps!.map((x) => x.id === np.id ? { ...np, client_name: x.client_name, kam_name: x.kam_name } : x)); setOpen((o) => o && { p: np, s: np.slots.find((s) => s.id === o.s.id)! }); };
  return (
    <>
      <div className="page-head"><div className="grow"><div className="eyebrow">Step 4 of 4 · Production</div><h1>Production</h1>
        <p>Approved scripts, ready for your team. {pending + revisions > 0 ? `Still with clients: ${pending} order${pending === 1 ? "" : "s"} awaiting approval, ${revisions} with revisions.` : "Nothing is waiting on clients right now."}</p></div>
        <div className="row">
          <label className="dsearch" style={{ width: 240, flex: "none" }}><Icon.search /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search client, project, video" aria-label="Search production" /></label>
          <div className="tabs seg-mini" role="tablist" style={{ margin: 0 }}>{(["list", "board"] as const).map((m) => <button key={m} role="tab" aria-selected={mode === m} className={mode === m ? "on" : ""} onClick={() => setMode(m)}>{m === "list" ? "List" : "Board"}</button>)}</div>
          <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Filter by team member" style={{ width: 170, height: 32 }}>
            <option value="">Whole team</option><option value="none">Unassigned</option>{team.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <label className="row small"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show delivered</label>
        </div>
      </div>
      <div className="prod-layout">
      <div className="prod-main">
      {cards.length === 0 && !who ? <Empty title="Nothing approved yet" icon={<Icon.board />}><p>When a client approves a script, it shows up here under Ready for production.</p></Empty> : (
        mode === "list" ? (
        <div className="card dtable-wrap"><div className="dtable-scroll"><table className="dtable">
          <thead><tr><th>Client</th><th>Project · video</th><th>Status</th><th>Assigned</th><th>Due</th><th>Approved</th></tr></thead>
          <tbody>{cols.flatMap((col) => cards.filter((c) => c.s.production!.status === col).sort((a, b) => (a.s.production!.due || "9").localeCompare(b.s.production!.due || "9"))).map(({ p, s }) => {
            const pr = s.production!;
            return (
              <tr key={s.id} onClick={() => setOpen({ p, s })} style={{ cursor: "pointer" }}>
                <td><span className="dt-main">{p.client_name}</span></td>
                <td className="dt-sub">{p.title} · {s.title}</td>
                <td><Pill k={`p_${pr.status}`}>{PROD_LABEL[pr.status]}</Pill></td>
                <td className="dt-sub">{pr.assignees?.length ? pr.assignees.map((a) => names[a] || "?").join(", ") : pr.status !== "delivered" ? <span className="dt-warn">Unassigned</span> : "—"}</td>
                <td className={pr.due && overdue(pr.due) && pr.status !== "delivered" ? "dt-warn" : "dt-sub"}>{pr.due ? fmtDate(pr.due) : "—"}</td>
                <td className="dt-sub">{s.approved_at ? timeAgo(s.approved_at) : "—"}</td>
              </tr>);
          })}
          {!cards.length && <tr><td colSpan={6} className="dt-empty">Nothing matches. <button className="linkbtn" onClick={() => { setQ(""); setWho(""); }}>Clear filters</button></td></tr>}
          </tbody></table></div></div>
        ) :
        <div className="kanban">
          {cols.map((col) => {
            const list = cards.filter((c) => c.s.production!.status === col).sort((a, b) => (a.s.production!.due || "9").localeCompare(b.s.production!.due || "9"));
            return (
              <div key={col} className={`kcol s-p_${col}`}>
                <div className="kcol-h"><i /><b>{PROD_LABEL[col]}</b><span className="badge count">{list.length}</span></div>
                {list.map(({ p, s }) => {
                  const t = typeOf(catalog, p.creative_type);
                  const pr = s.production!;
                  return (
                    <button key={s.id} className="kcard" onClick={() => setOpen({ p, s })}>
                      <b>{p.client_name}</b><span>{s.title} · {t.short}{p.brief.duration_sec ? ` · ${String(p.brief.duration_sec)}s` : ""}</span>
                      <small className="muted">{p.title}</small>
                      <div className="row" style={{ marginTop: 8 }}>
                        {pr.due && <span className={`chip-meta ${overdue(pr.due) && col !== "delivered" ? "late" : ""}`}><Icon.clock /> {fmtDate(pr.due)}</span>}
                        {(pr.assignees || []).map((a) => <span key={a} className="chip-meta"><Icon.user /> {names[a] || "?"}</span>)}
                        {!pr.assignees?.length && col !== "delivered" && <span className="chip-meta warn">Unassigned</span>}
                      </div>
                    </button>
                  );
                })}
                {!list.length && <p className="kempty">None</p>}
              </div>
            );
          })}
        </div>
      )}
      </div>
      <HandoffQueue projects={projects} onChanged={replace} onOpen={(c) => setOpen(c)} />
      </div>
      {open && <Modal wide title={`${open.p.client_name} · ${open.s.title}`} onClose={() => setOpen(null)} actions={<><Link className="btn ghost" to={`/desk/p/${open.p.id}`}>Open project</Link><button className="btn" onClick={() => setOpen(null)}>Close</button></>}>
        <ProdEditor p={open.p} slot={open.s} team={team} onSaved={replace} key={open.s.id + open.s.production!.updated_at} />
        <div className="grid2 top" style={{ marginTop: 14 }}>
          <div><h3 className="sec-h">Approved script</h3>{(() => { const o = open.s.options.find((x) => x.id === open.s.approved_option); return o ? <OptionDoc o={o} sceneLabel={typeOf(catalog, open.p.creative_type).scene_label} showInternal /> : null; })()}</div>
          <div><h3 className="sec-h">Brief and assets</h3><BriefView cat={catalog} p={open.p} compact /></div>
        </div>
      </Modal>}
    </>
  );
}

const HANDOFF: Record<string, [string, string]> = {
  queued: ["k_note", "Waiting for Tracker"], pending: ["client_review", "Sending"], sent: ["o_approved", "In Tracker"], failed: ["changes_requested", "Not sent"],
};

/** Approved scripts, newest first, with whether each has reached the Tracker. */
function HandoffQueue({ projects, onChanged, onOpen }: { projects: Project[]; onChanged: (p: Project) => void; onOpen: (c: Card) => void }) {
  const { me } = useDesk();
  const toast = useToast();
  const items = projects.flatMap((p) => p.slots.filter((s) => s.status === "approved").map((s) => ({ p, s })))
    .sort((a, b) => (b.s.approved_at || "").localeCompare(a.s.approved_at || "")).slice(0, 40);
  const queued = items.filter((x) => (x.s.handoff?.status || "queued") === "queued").length;
  const resend = async (p: Project, sid: string) => {
    try { onChanged(await desk.post<Project>(`/projects/${p.id}/slots/${sid}/handoff`)); toast("Sending to the Tracker", "ok"); } catch (e) { toast((e as Error).message, "error"); }
  };
  return (
    <aside className="card hq" aria-label="Approved scripts">
      <div className="sec-row"><h3>Approved scripts</h3><span className="badge count">{items.length}</span></div>
      {queued > 0 && <p className="hint">The Tracker isn't connected yet, so {queued === items.length ? "these wait" : `${queued} wait`} here and go out automatically once it is. Nothing needs re-typing.</p>}
      {items.length === 0 ? <p className="muted small">Approved scripts appear here the moment a client says yes.</p> : (
        <ul className="hq-list">{items.map(({ p, s }) => {
          const h = HANDOFF[s.handoff?.status || "queued"];
          return (
            <li key={s.id}>
              <button className="hq-item" onClick={() => onOpen({ p, s })}><b>{p.client_name}</b><span>{p.title} · {s.title}</span><small className="muted">Approved {timeAgo(s.approved_at)} by {s.approved_by}</small></button>
              <div className="row" style={{ gap: 6 }}><Pill k={h[0]}>{h[1]}</Pill>
                {s.handoff?.status === "failed" && can(me, "production") && <button className="linkbtn small" onClick={() => resend(p, s.id)} title={s.handoff.error}>Resend</button>}</div>
            </li>
          );
        })}</ul>
      )}
    </aside>
  );
}
