import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Icon, Modal, PageSkeleton, timeAgo, useToast } from "../../components/ui";
import { can, desk, fmtDate, Option, Project, PROJECT_LABEL, Slot } from "../api";
import { useDesk } from "../DeskApp";
import { useAsk, BriefForm, BriefView, Empty, OptionDoc, OptionDraft, OptionEditor, OptionStatusPill, Pill, SlotPill, StageBar, Thread, typeOf, useDebounced, DateInput } from "../components";
import { ClientLinkButton } from "./Clients";
import { ProdEditor } from "./ProductionBoard";

type Tab = "brief" | "scripts" | "production" | "activity";

export default function ProjectPage() {
  const { id } = useParams();
  const { me, catalog } = useDesk();
  const toast = useToast();
  const nav = useNavigate();
  const [p, setRaw] = useState<Project | null>(null);
  // mutation responses carry the project only; keep the client and KAM details from the first load
  const setP = useCallback((np: Project) => setRaw((prev) => ({ ...np, client: np.client || prev?.client, kam_name: np.kam_name ?? prev?.kam_name })), []);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<Tab | null>(null);
  const [ask, askUi] = useAsk();
  const load = useCallback(() => desk.get<Project>(`/projects/${id}`).then(setP).catch((e) => setErr(e.message)), [id, setP]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (p && !tab) setTab(p.status === "draft" || p.status === "needs_info" ? "brief" : can(me, "production") && p.summary.approved > p.summary.delivered && !p.summary.scripting && !p.summary.changes_requested ? "production" : "scripts");
  }, [p, tab, me]);
  const [dup, setDup] = useState(false);
  const [editMeta, setEditMeta] = useState(false);

  if (err) return <Empty title="Couldn't open this project">{err}<p><Link to="/desk">Back to dashboard</Link></p></Empty>;
  if (!p || !tab) return <PageSkeleton />;
  const t = typeOf(catalog, p.creative_type);
  const tier = t.tiers.find((x) => x.id === p.tier);
  const isDraft = p.status === "draft" || p.status === "needs_info";
  const run = async (fn: () => Promise<Project>, ok?: string) => { try { setP(await fn()); if (ok) toast(ok, "ok"); } catch (e) { toast((e as Error).message, "error"); } };
  const del = async () => {
    if (!await ask({ title: "Delete this project?", body: "The brief, scripts and feedback will be deleted for everyone. This can't be undone.", confirm: "Delete project", danger: true })) return;
    try { await desk.del(`/projects/${p.id}`); toast("Project deleted", "ok"); nav("/desk"); } catch (e) { toast((e as Error).message, "error"); }
  };

  return (
    <>
      {askUi}
      <Link to="/desk" className="link-arrow back"><Icon.back /> Briefs</Link>
      <div className="phead">
        <div className="grow">
          <h1>{p.title}</h1>
          <div className="phead-meta">
            <Pill k={p.status === "active" ? "p_in" : p.status === "delivered" ? "p_delivered" : p.status}>{PROJECT_LABEL[p.status]}</Pill>
            <span>{p.client?.name || p.client_name}</span>
            <span>{t.label}{tier ? ` · ${tier.label}` : ""}{p.quantity > 1 ? ` · ${p.quantity} × ${t.unit}` : ""}</span>
            <span>{p.due_date ? `Due ${fmtDate(p.due_date)}` : "No delivery date"}</span>
            {!isDraft && p.kam_name && <span>{p.kam_name}</span>}
            {can(me, "briefs") && <button className="linkbtn" onClick={() => setEditMeta(true)}>Edit details</button>}
          </div>
        </div>
        <div className="row">
          {!isDraft && p.client && can(me, "clients") && <ClientLinkButton c={p.client} />}
          <details className="more">
            <summary className="btn sm ghost" aria-label="More actions"><Icon.more /></summary>
            <div className="more-menu card">
              {isDraft && <button onClick={() => setTab(tab === "activity" ? "brief" : "activity")}>{tab === "activity" ? "Back to the brief" : "Messages & activity"}</button>}
              {can(me, "briefs") && <button onClick={() => setDup(true)}><Icon.copy /> Duplicate</button>}
              {isDraft && p.client && can(me, "clients") && <ClientLinkButton c={p.client} />}
              {(me.role === "admin" || (p.status === "draft" && p.kam_id === me.id)) && <button className="danger" onClick={del}><Icon.trash /> Delete</button>}
            </div>
          </details>
        </div>
      </div>
      {editMeta && <MetaModal p={p} setP={setP} onClose={() => setEditMeta(false)} />}

      {!isDraft && <div className="proj-progress card"><StageBar s={p.summary} /><div className="pp-legend">
        <span className="s-scripting">{p.summary.scripting} scripting</span><span className="s-client_review">{p.summary.client_review} pending approval</span>
        <span className="s-changes_requested">{p.summary.changes_requested} revisions</span><span className="s-p_ready">{p.summary.approved} approved</span>
        <span className="s-p_in">{p.summary.in_production} in production</span><span className="s-p_delivered">{p.summary.delivered} delivered</span></div></div>}

      {!isDraft && <FlowSteps p={p} isDraft={isDraft} go={setTab} />}
      {can(me, "scripts") && !isDraft && <GeneratePanel p={p} setP={setP} />}

      {p.status === "needs_info" && <div className="banner"><Icon.alert /><div><b>The creative team needs a few more details</b><br />{p.info_request}<br /><span className="small">Update the brief below, then submit it again.</span></div></div>}

      {!isDraft && <div className="tabs" role="tablist">
        {([["brief", `Brief${p.missing.length && isDraft ? ` · ${p.missing.length} to fill` : ""}`], ["scripts", "Scripts"], ...(can(me, "production") ? [["production", "Production"]] : []), ["activity", "Activity"]] as [Tab, string][]).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)} disabled={isDraft && k !== "brief" && k !== "activity"}>{l}
            {k === "scripts" && p.summary.changes_requested > 0 && <span className="badge count">{p.summary.changes_requested}</span>}
            {k === "production" && p.summary.approved - p.summary.delivered > 0 && <span className="badge count">{p.summary.approved - p.summary.delivered}</span>}
          </button>
        ))}
      </div>}

      {dup && <DuplicateModal p={p} onClose={() => setDup(false)} />}
      {tab === "brief" && <BriefTab key={p.tier} p={p} setP={setP} run={run} />}
      {tab === "scripts" && <ScriptsTab p={p} run={run} />}
      {tab === "production" && <ProductionTab p={p} setP={setP} />}
      {tab === "activity" && (
        <div className="grid2 top">
          <div className="card"><h2>Messages</h2><p className="hint">For anything about the whole project. Feedback on a specific script goes on the Scripts tab.</p>
            <Thread comments={p.comments.filter((c) => !c.slot_id)} allowInternal
              onPost={(text, internal) => run(() => desk.post<Project>(`/projects/${p.id}/comments`, { text, internal }))} />
          </div>
          <div className="card"><h2>Activity</h2>
            <ul className="activity">{[...(p.activity || [])].reverse().map((a, i) => <li key={i}><b>{a.who}</b> {a.text}<time>{timeAgo(a.at)}</time></li>)}</ul>
          </div>
        </div>
      )}
    </>
  );
}

// ------------------------------------------------------------------ brief

function BriefTab({ p, setP, run }: { p: Project; setP: (p: Project) => void; run: (fn: () => Promise<Project>, ok?: string) => Promise<void> }) {
  const { me, catalog } = useDesk();
  const toast = useToast();
  const t = typeOf(catalog, p.creative_type);
  const isDraft = p.status === "draft" || p.status === "needs_info";
  const [editing, setEditing] = useState(isDraft);
  const [brief, setBrief] = useState(p.brief);
  const [saving, setSaving] = useState("");
  const [askInfo, setAskInfo] = useState(false);
  const [note, setNote] = useState("");
    const debounced = useDebounced(brief, 900);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (!editing || !isDraft) return;  // submitted briefs save on "Save changes" so the change is logged once
    setSaving("Saving…");
    desk.put<Project>(`/projects/${p.id}`, { brief: debounced }).then((x) => { setP(x); setSaving("Saved"); }).catch((e) => { setSaving(""); toast(e.message, "error"); });
  }, [debounced]); // eslint-disable-line react-hooks/exhaustive-deps

  const canEdit = can(me, "briefs");
  if (!editing) return (
    <div className="grid-brief">
      <div className="card"><BriefView cat={catalog} p={p} /></div>
      <aside className="stack">
        {canEdit && <button className="btn block" onClick={() => setEditing(true)}><Icon.edit /> Edit brief</button>}
        {can(me, "scripts") && <button className="btn block" onClick={() => setAskInfo(true)}><Icon.flag /> Ask for more details</button>}
        {p.missing.length > 0 && <div className="card"><h3>Still missing</h3><ul className="misslist">{p.missing.map((m) => <li key={m.key}>{m.label}</li>)}</ul></div>}
      </aside>
      {askInfo && <Modal title="What do you need from the account manager?" onClose={() => setAskInfo(false)}
        actions={<><button className="btn ghost" onClick={() => setAskInfo(false)}>Cancel</button><button className="btn primary" disabled={!note.trim()} onClick={() => run(() => desk.post<Project>(`/projects/${p.id}/request-info`, { note }), "Sent back to the account manager").then(() => setAskInfo(false))}>Send back</button></>}>
        <p className="muted">The brief goes back to the account manager marked "Needs details". Any scripts you've already written are kept.</p>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. We need raw product photos (front, back and a label close-up) and how to pronounce the brand name." autoFocus />
      </Modal>}
    </div>
  );

  const missing = p.missing.length;
  async function autofill(url: string) {
    try {
      await desk.put<Project>(`/projects/${p.id}`, { brief });  // keep anything typed in the last second
      const r = await desk.post<Project & { autofill: { filled: string[]; images: string[]; note: string } }>(`/projects/${p.id}/autofill`, { url });
      first.current = true; setP(r); setBrief(r.brief);
      return r.autofill;
    } catch (e) { toast((e as Error).message, "error"); }
  }
  return (
    <>
      <BriefForm cat={catalog} t={t} tier={p.tier} brief={brief} onChange={setBrief} saving={saving} prefill={p.prefill}
        review={<div className="breview"><BriefView cat={catalog} p={{ ...p, brief }} /></div>}
        onAutofill={isDraft ? autofill : undefined}
        footer={
          <div className="submitbar card">
            {isDraft ? (<>
              <div className="grow"><b>{missing ? `${missing} required field${missing > 1 ? "s" : ""} to go` : "The brief is ready to submit"}</b>
                <p className="small muted" style={{ margin: 0 }}>{missing ? `Still needed: ${p.missing.map((m) => m.label).join(", ")}.` : "The creative team will start on scripts as soon as you submit."}</p></div>
              <button className="btn primary lg" disabled={saving === "Saving…"} onClick={async () => {
                if (missing) {  // take them to the first unanswered question instead of a dead button
                  toast(`Fill in ${missing} more required field${missing > 1 ? "s" : ""} first. Taking you to the first one.`, "error");
                  (document.querySelector(".bmissing button") as HTMLButtonElement | null)?.click();
                  return;
                }
                await desk.put<Project>(`/projects/${p.id}`, { brief });
                await run(() => desk.post<Project>(`/projects/${p.id}/submit`), p.status === "needs_info" ? "Brief re-submitted" : "Brief submitted. The creative team has it now.");
              }}><Icon.share /> {p.status === "needs_info" ? "Submit again" : "Submit brief"}</button>
            </>) : (<>
              <div className="grow small muted">The creative team will see what you changed in the activity log.</div>
              <button className="btn ghost" onClick={() => { setBrief(p.brief); setEditing(false); }}>Cancel</button>
              <button className="btn primary" onClick={() => run(() => desk.put<Project>(`/projects/${p.id}`, { brief }), "Brief saved").then(() => setEditing(false))}><Icon.save /> Save changes</button>
            </>)}
          </div>
        } />
    </>
  );
}

// ------------------------------------------------------------------ scripts

function ScriptsTab({ p, run }: { p: Project; run: (fn: () => Promise<Project>, ok?: string) => Promise<void> }) {
  const { me, catalog } = useDesk();
  const t = typeOf(catalog, p.creative_type);
  const [sel, setSel] = useState(() => (p.slots.find((s) => s.status === "changes_requested") || p.slots.find((s) => s.status === "scripting") || p.slots[0])?.id);
  const [editor, setEditor] = useState<Option | "new" | null>(null);
  const [copyFrom, setCopyFrom] = useState<Option | null>(null);
  const [sharing, setSharing] = useState(false);
  const [showBrief, setShowBrief] = useState(false);
  const [history, setHistory] = useState<string>("");
  const [ask, askUi] = useAsk();
  const slot = p.slots.find((s) => s.id === sel) || p.slots[0];
  const admin = can(me, "scripts");
  const base = `/projects/${p.id}/slots/${slot?.id}`;
  const shareable = p.slots.filter((s) => s.status !== "approved" && s.options.some((o) => o.status === "draft"));
  if (!slot) return <Empty title="No deliverables yet">They're created when the brief is submitted.</Empty>;
  const visibleOpts = slot.options.filter((o) => o.status !== "archived");

  return (
    <div className="scripts-layout">
      {askUi}
      <aside className="slotlist card">
        <div className="sec-row" style={{ padding: "4px 6px 10px" }}><h3>{p.slots.length} deliverables</h3>
          {admin && shareable.length > 0 && <button className="btn sm primary" onClick={() => setSharing(true)}><Icon.share /> Send to client ({shareable.length})</button>}</div>
        {p.slots.map((s) => (
          <button key={s.id} className={`slotitem ${s.id === slot.id ? "on" : ""}`} onClick={() => setSel(s.id)}>
            <span className="grow"><b>{s.title}</b><small>{s.options.filter((o) => o.status !== "archived").length} option{s.options.length !== 1 ? "s" : ""}{s.options.some((o) => o.status === "draft") ? " · drafts" : ""}</small></span>
            <SlotPill s={s} />
          </button>
        ))}
      </aside>

      <section className="slotdetail">
        <div className="sec-row" style={{ marginBottom: 12, flexWrap: "wrap" }}>
          <div className="row"><h2 style={{ fontSize: 22 }}>{slot.title}</h2><SlotPill s={slot} />
            {admin && <button className="btn ghost sm" onClick={async () => { const n = await ask({ title: "Rename deliverable", confirm: "Save", input: slot.title, inputLabel: "Name" }); if (n) run(() => desk.put<Project>(base, { title: n })); }}><Icon.edit /> Rename</button>}</div>
          <div className="row">
            <button className="btn sm ghost" onClick={() => setShowBrief(true)}><Icon.doc /> Brief</button>
            {admin && slot.status !== "approved" && <button className="btn sm primary" onClick={() => setEditor("new")}><Icon.plus /> Add script option</button>}
          </div>
        </div>
        {slot.status === "approved" && <div className="banner info"><Icon.check /> Approved by {slot.approved_by} {timeAgo(slot.approved_at)}. {admin ? "You'll find it on the production board." : "The creative team will take it from here."}</div>}
        {slot.status === "changes_requested" && <div className="banner"><Icon.alert /> The client asked for changes. Edit the script, which saves it as a new version, then share it again.</div>}
        {!admin && slot.status === "scripting" && <p className="muted">The creative team is working on scripts for this one.</p>}

        {visibleOpts.length === 0 ? (
          <Empty title="No script options yet">{admin ? <><p>Write two or three different directions so the client has a real choice.</p><button className="btn primary" onClick={() => setEditor("new")}><Icon.plus /> Add script option</button></> : null}</Empty>
        ) : (
          <div className="optcompare">
            {visibleOpts.map((o) => (
              <article key={o.id} className={`card optcard st-${o.status}`}>
                <div className="optcard-h"><b>{o.label}</b><OptionStatusPill o={o} />{o.preferred && <Pill k="k_prefer">Client's favourite</Pill>}<span className="grow" />
                  {admin && o.status !== "approved" && o.status !== "not_selected" && <>
                    <button className="btn ghost icon sm" title="Edit" aria-label="Edit option" onClick={() => setEditor(o)}><Icon.edit /></button>
                    <button className="btn ghost icon sm" title="Copy to other deliverables" aria-label="Copy to other deliverables" onClick={() => setCopyFrom(o)}><Icon.copy /></button>
                    <button className="btn ghost icon sm" title="Remove" aria-label="Remove option" onClick={async () => { if (await ask({ title: `Remove ${o.label}?`, body: o.status === "draft" && o.version === 1 ? "This draft hasn't been shared, so it will be deleted." : "The client won't see it any more. Its history is kept.", confirm: "Remove", danger: true })) run(() => desk.post<Project>(`${base}/options/${o.id}/archive`)); }}><Icon.trash /></button>
                  </>}
                </div>
                <OptionDoc o={o} sceneLabel={t.scene_label} showInternal={me.role !== "client"} />
                {(o.history?.length || 0) > 0 && <button className="btn ghost sm" onClick={() => setHistory(history === o.id ? "" : o.id)}>{history === o.id ? "Hide" : "Show"} earlier versions ({o.history!.length})</button>}
                {history === o.id && o.history!.slice().reverse().map((h, i) => <div key={i} className="oldver"><small>v{h.version} · {timeAgo(h.at)}</small><OptionDoc o={{ ...o, ...h, notes_internal: "" } as Option} sceneLabel={t.scene_label} /></div>)}
                {admin && slot.status !== "approved" && o.status !== "archived" && (
                  <button className="btn sm ghost" style={{ marginTop: 8 }} onClick={async () => { if (await ask({ title: `Approve ${o.label} without client review?`, body: "Use this when the package doesn't include script sign-off, or when the client approved on WhatsApp or email. The script goes straight to production.", confirm: "Approve script" })) run(() => desk.post<Project>(`${base}/options/${o.id}/approve-internal`), "Approved. It's on the production board now."); }}><Icon.check /> Approve for client</button>
                )}
              </article>
            ))}
          </div>
        )}
        <div className="card" style={{ marginTop: 16 }}>
          <h3>Feedback on {slot.title}</h3>
          <Thread comments={p.comments.filter((c) => c.slot_id === slot.id)} allowInternal
            onPost={(text, internal) => run(() => desk.post<Project>(`${base}/feedback`, { text, internal, kind: "comment" }))} />
        </div>
      </section>

      {editor && <OptionEditor t={t} p={p} initial={editor === "new" ? undefined : editor} onClose={() => setEditor(null)}
        onSave={(o: OptionDraft) => run(() => editor === "new" ? desk.post<Project>(`${base}/options`, o) : desk.put<Project>(`${base}/options/${editor.id}`, o), "Saved")} />}
      {copyFrom && <CopyModal p={p} slot={slot} o={copyFrom} onClose={() => setCopyFrom(null)} run={run} />}
      {sharing && <ShareModal p={p} slots={shareable} onClose={() => setSharing(false)} run={run} />}
      {showBrief && <Modal wide title="Brief" onClose={() => setShowBrief(false)} actions={<button className="btn" onClick={() => setShowBrief(false)}>Close</button>}><BriefView cat={catalog} p={p} compact /></Modal>}
    </div>
  );
}

function CopyModal({ p, slot, o, onClose, run }: { p: Project; slot: Slot; o: Option; onClose: () => void; run: (fn: () => Promise<Project>, ok?: string) => Promise<void> }) {
  const targets = p.slots.filter((s) => s.id !== slot.id && s.status !== "approved");
  const [ids, setIds] = useState<string[]>(targets.filter((s) => !s.options.length).map((s) => s.id));
  return (
    <Modal title={`Copy ${o.label} to other deliverables`} onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ids.length} onClick={() => run(() => desk.post<Project>(`/projects/${p.id}/slots/${slot.id}/options/${o.id}/copy`, { slot_ids: ids }), `Copied to ${ids.length} deliverable${ids.length > 1 ? "s" : ""}`).then(onClose)}>Copy as drafts</button></>}>
      <p className="muted">Each copy is a separate draft, so you can change it for each one, for example with a different hook.</p>
      <SlotChecklist slots={targets} ids={ids} setIds={setIds} />
    </Modal>
  );
}

function ShareModal({ p, slots, onClose, run }: { p: Project; slots: Slot[]; onClose: () => void; run: (fn: () => Promise<Project>, ok?: string) => Promise<void> }) {
  const [ids, setIds] = useState(slots.map((s) => s.id));
  const [msg, setMsg] = useState("");
  return (
    <Modal title="Send scripts to the client" onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ids.length} onClick={() => run(() => desk.post<Project>(`/projects/${p.id}/share`, { slot_ids: ids, message: msg }), "Sent. The client can review them on their link.").then(onClose)}><Icon.share /> Send {ids.length} to client</button></>}>
      <p className="muted">The client will see the draft options in the deliverables you pick. Team notes stay hidden.</p>
      <SlotChecklist slots={slots} ids={ids} setIds={setIds} />
      <label className="field"><span className="label">Message to the client <em>optional</em></span><textarea className="short" value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="e.g. Here are three directions for Video 1. We like Option B best." /></label>
    </Modal>
  );
}

function SlotChecklist({ slots, ids, setIds }: { slots: Slot[]; ids: string[]; setIds: (x: string[]) => void }) {
  return (
    <div className="dchecklist">
      <label className="row small"><input type="checkbox" checked={ids.length === slots.length} onChange={(e) => setIds(e.target.checked ? slots.map((s) => s.id) : [])} /> <b>All</b></label>
      {slots.map((s) => <label key={s.id} className="row small"><input type="checkbox" checked={ids.includes(s.id)} onChange={() => setIds(ids.includes(s.id) ? ids.filter((x) => x !== s.id) : [...ids, s.id])} />{s.title} <SlotPill s={s} /></label>)}
    </div>
  );
}

// ------------------------------------------------------------------ production

function ProductionTab({ p, setP }: { p: Project; setP: (p: Project) => void }) {
  const approved = p.slots.filter((s) => s.status === "approved");
  const pending = p.slots.length - approved.length;
  return (
    <div className="stack">
      {pending > 0 && <p className="muted">{pending} deliverable{pending > 1 ? "s are" : " is"} still being scripted or reviewed by the client. Only approved scripts appear here.</p>}
      {approved.length === 0 ? <Empty title="Nothing to produce yet">Scripts appear here once the client approves them.</Empty> :
        approved.map((s) => <ProdEditor key={s.id} p={p} slot={s} onSaved={setP} />)}
    </div>
  );
}

/** Copies a brief as new drafts: for a client who orders several near-identical creatives. */
function DuplicateModal({ p, onClose }: { p: Project; onClose: () => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const [n, setN] = useState(1);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const made = await desk.post<{ id: string; title: string }[]>(`/projects/${p.id}/duplicate`, { copies: n });
      toast(n === 1 ? "Copy created. Change what's different and submit it." : `${n} copies created as drafts on the dashboard.`, "ok");
      onClose(); nav(n === 1 ? `/desk/p/${made[0].id}` : "/desk");
    } catch (e) { toast((e as Error).message, "error"); setBusy(false); }
  };
  return (
    <Modal title="Duplicate this brief" onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={go} disabled={busy}><Icon.copy /> {n === 1 ? "Create 1 copy" : `Create ${n} copies`}</button></>}>
      <p className="muted">Each copy is a new draft with the same client, package, brief, links and voice notes. Open each one, change what's different (product, hook, offer…) and submit it.</p>
      <label className="field"><span className="label">How many copies?</span>
        <div className="stepper"><button type="button" className="btn" onClick={() => setN(Math.max(1, n - 1))} aria-label="Fewer">−</button>
          <input type="number" min={1} max={20} value={n} onChange={(e) => setN(Math.max(1, Math.min(20, Number(e.target.value) || 1)))} aria-label="Number of copies" />
          <button type="button" className="btn" onClick={() => setN(Math.min(20, n + 1))} aria-label="More">+</button></div></label>
    </Modal>
  );
}

// ------------------------------------------------------------------ flow

type FlowState = "done" | "now" | "todo";
function FlowSteps({ p, isDraft, go }: { p: Project; isDraft: boolean; go: (t: Tab) => void }) {
  const { me } = useDesk();
  const s = p.summary;
  const total = s.total || p.slots.length || 1;
  const anyOpts = p.slots.some((x) => x.options.some((o) => o.status !== "archived"));
  const st: FlowState[] = [
    isDraft ? "now" : "done",
    isDraft ? "todo" : s.scripting + s.changes_requested > 0 && !(s.client_review > 0 && s.scripting === 0) ? "now" : "done",
    isDraft || (s.client_review === 0 && s.approved === 0) ? "todo" : s.approved >= total ? "done" : "now",
    s.delivered >= total ? "done" : s.approved > 0 ? "now" : "todo",
  ];
  const note = [
    isDraft ? (p.missing.length ? `${p.missing.length} to fill` : "Ready to submit") : "Submitted",
    isDraft ? "Waiting for the brief" : `${s.scripting} writing · ${s.changes_requested} revising${anyOpts ? "" : " · no drafts yet"}`,
    `${s.client_review} with client · ${s.approved} approved`,
    `${s.in_production} in production · ${s.delivered} delivered`,
  ];
  const tabs: Tab[] = ["brief", "scripts", "scripts", can(me, "production") ? "production" : "scripts"];
  const next = isDraft ? "Complete and submit the brief"
    : s.changes_requested ? `Revise ${s.changes_requested} script${s.changes_requested > 1 ? "s" : ""} the client sent back`
    : s.scripting && !anyOpts ? "Generate scripts or write the first options"
    : s.scripting ? "Finish the drafts and send them to the client"
    : s.client_review ? "Waiting for the client to approve"
    : s.approved > s.delivered ? "Assign and deliver in production" : "All delivered";
  return (
    <div className="flow card" aria-label="Project progress">
      <ol>{["Brief", "Scripts", "Client review", "Production"].map((l, i) => (
        <li key={l} className={`fs ${st[i]}`}><button onClick={() => !(isDraft && i > 0) && go(tabs[i])} disabled={isDraft && i > 0}>
          <i aria-hidden>{st[i] === "done" ? <Icon.check /> : i + 1}</i><span><b>{l}</b><small>{note[i]}</small></span></button></li>))}</ol>
      <div className="flow-next"><span>Next</span>{next}</div>
    </div>
  );
}

function GeneratePanel({ p, setP }: { p: Project; setP: (p: Project) => void }) {
  const toast = useToast();
  const g = p.generation;
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!g?.running) return;
    const t = setInterval(() => desk.get<{ project: Project }>(`/projects/${p.id}/generation`).then((r) => setP(r.project)).catch(() => {}), 4000);
    return () => clearInterval(t);
  }, [g?.running, p.id, setP]);
  const empty = p.slots.filter((s) => (s.status === "scripting" || s.status === "changes_requested") && !s.options.some((o) => o.status !== "archived"));
  const start = async () => {
    setBusy(true);
    try { const r = await desk.post<Project>(`/projects/${p.id}/generate`, {}); setP(r); toast("Generating scripts", "ok"); }
    catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  if (!g?.total && !empty.length) return null;
  const pct = g?.total ? Math.round(((g.done + g.failed) / g.total) * 100) : 0;
  return (
    <div className="genp card">
      <div className="genp-head">
        <div className="grow"><b>{g?.running ? "Generating scripts…" : g?.total && g.failed && !g.done ? "Scripts couldn't be generated" : g?.total ? `Generated ${g.done} of ${g.total} drafts` : "Generate scripts"}</b>
          <small>{g?.running ? "Drafts land on the Scripts tab as they finish. You can leave this page." : g?.failed ? `${g.failed} draft${g.failed > 1 ? "s" : ""} failed, often because the product page couldn't be read. Check the product link and try again, or write the script by hand.` : empty.length ? `2 options for each of ${empty.length} deliverable${empty.length > 1 ? "s" : ""} without scripts, written from the brief.` : g?.failed ? `${g.failed} failed. Write those by hand or try again.` : "Review the drafts, then send them to the client."}</small></div>
        {!g?.running && empty.length > 0 && <button className="btn sm primary" disabled={busy} onClick={start}><Icon.spark /> {busy ? "Starting…" : g?.failed ? "Try again" : "Generate script"}</button>}
      </div>
      {!!g?.total && <>
        <div className={`genp-bar ${g.failed && !g.done && !g.running ? "bad" : ""}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${pct}%` }} /></div>
        {(g.running || g.failed > 0) && <ul className="genp-runs">{g.runs.map((r) => <li key={r.job_id} className={r.status}><span>{r.slot} · Option {String.fromCharCode(64 + r.n)}</span><em>{r.step || (r.status === "queued" ? "Waiting to start" : r.status)}</em></li>)}</ul>}
      </>}
    </div>
  );
}

function MetaModal({ p, setP, onClose }: { p: Project; setP: (p: Project) => void; onClose: () => void }) {
  const { catalog } = useDesk();
  const toast = useToast();
  const t = typeOf(catalog, p.creative_type);
  const [m, setM] = useState({ title: p.title, due_date: p.due_date, tier: p.tier });
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try { setP(await desk.put<Project>(`/projects/${p.id}`, m)); toast("Saved"); onClose(); }
    catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  }
  return (
    <Modal title="Project details" onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy || !m.title.trim()} onClick={save}>Save</button></>}>
      <label className="field"><span className="label">Project name</span><input type="text" value={m.title} onChange={(e) => setM({ ...m, title: e.target.value })} /></label>
      <label className="field"><span className="label">Delivery date <em>optional</em></span><DateInput value={m.due_date} onChange={(v) => setM({ ...m, due_date: v })} /></label>
      {t.tiers.length > 0 && <div className="field"><span className="label" id="l-tier">Package</span>
        <div className="dchoice" role="radiogroup" aria-labelledby="l-tier">{t.tiers.map((x) => <button type="button" key={x.id} role="radio" aria-checked={m.tier === x.id} className={m.tier === x.id ? "on" : ""}
          onClick={() => setM({ ...m, tier: x.id })}>{x.label}{x.max_sec ? ` · up to ${x.max_sec}s` : ""}</button>)}</div></div>}
    </Modal>
  );
}
