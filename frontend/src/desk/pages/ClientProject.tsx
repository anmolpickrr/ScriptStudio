import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Icon, Modal, PageSkeleton, Spinner, timeAgo, useToast } from "../../components/ui";
import { desk, fmtDate, Option, Project, Slot } from "../api";
import { useDesk } from "../DeskApp";
import { BriefView, ClientSlotPill, Empty, OptionDoc, Pill, Thread, typeOf } from "../components";

/** The client's review screen: pick a deliverable, compare options side by side, approve or ask for changes. */
export default function ClientProject() {
  const { id } = useParams();
  const { catalog } = useDesk();
  const toast = useToast();
  const [p, setP] = useState<Project | null>(null);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState("");
  const [act, setAct] = useState<{ kind: "approve" | "changes"; o: Option } | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [brief, setBrief] = useState(false);
  const load = useCallback(() => desk.get<Project>(`/projects/${id}`).then((x) => {
    setP(x);
    setSel((cur) => cur || (x.slots.find((s) => s.status === "client_review") || x.slots[0])?.id || "");
  }).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  if (err) return <Empty title="Couldn't open this project">{err}</Empty>;
  if (!p) return <PageSkeleton />;
  const t = typeOf(catalog, p.creative_type);
  const slot = p.slots.find((s) => s.id === sel) || p.slots[0];
  const toReview = p.slots.filter((s) => s.status === "client_review");
  const next = (from: Slot) => toReview.find((s) => s.id !== from.id);

  const submit = async () => {
    if (!act || !slot) return;
    setBusy(true);
    try {
      const np = await desk.post<Project>(`/projects/${p.id}/slots/${slot.id}/feedback`, { option_id: act.o.id, kind: act.kind, text });
      setP(np); setAct(null); setText("");
      toast(act.kind === "approve" ? `${slot.title} approved. We'll start production.` : "Thanks. We'll revise it and send you a new version.", "ok");
      const n = act.kind === "approve" ? next(slot) : undefined;
      if (n) setSel(n.id);
    } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };

  const reviewable = slot && (slot.status === "client_review" || slot.status === "changes_requested");
  return (
    <>
      <Link to="/desk" className="link-arrow back"><Icon.back /> Your projects</Link>
      <div className="page-head"><div className="grow"><div className="eyebrow">{t.label} · {p.quantity} {t.unit}s</div><h1>{p.title}</h1>
        <p>{toReview.length ? `${toReview.length} ${t.unit}${toReview.length > 1 ? "s" : ""} need${toReview.length > 1 ? "" : "s"} your review. Compare the options, then approve one or tell us what to change.` : "Nothing needs your review right now."}</p></div>
        <button className="btn" onClick={() => setBrief(true)}><Icon.doc /> View brief</button></div>

      {p.slots.length === 0 ? <Empty title="Scripts are on the way">We're working on your brief and will share options here soon.</Empty> : (
        <div className="scripts-layout">
          <aside className="slotlist card">
            {p.slots.map((s) => (
              <button key={s.id} className={`slotitem ${s.id === slot.id ? "on" : ""}`} onClick={() => setSel(s.id)}>
                <span className="grow"><b>{s.title}</b><small>{s.options.length ? `${s.options.length} option${s.options.length > 1 ? "s" : ""}` : "In progress"}</small></span>
                <ClientSlotPill s={s} />
              </button>
            ))}
          </aside>
          <section className="slotdetail">
            <div className="row" style={{ marginBottom: 12 }}><h2 style={{ fontSize: 22 }}>{slot.title}</h2><ClientSlotPill s={slot} /></div>
            {slot.status === "approved" && <div className="banner info"><Icon.check /> You approved this {timeAgo(slot.approved_at)}.{slot.production?.status === "delivered" && slot.production.delivery_link ? <> Your creative is ready. <a href={slot.production.delivery_link} target="_blank" rel="noreferrer noopener">Open the files <Icon.ext /></a></> : slot.production?.due ? ` We expect to deliver it by ${fmtDate(slot.production.due)}.` : " Our team is working on it now."}</div>}
            {slot.status === "changes_requested" && <div className="banner"><Icon.clock /> We're working on your changes and will share the new version here. You can still approve a different option in the meantime.</div>}
            {slot.options.length === 0 ? <Empty title="Scripts are on the way">We'll share the options for {slot.title} here.</Empty> : (
              <div className={`optcompare n${slot.options.length}`}>
                {slot.options.map((o) => (
                  <article key={o.id} className={`card optcard client st-${o.status}`}>
                    <div className="optcard-h"><b>{o.label}</b>
                      {o.status === "approved" && <Pill k="o_approved">Approved</Pill>}
                      {o.status === "changes" && <Pill k="o_changes">Changes requested</Pill>}
                      {o.version > 1 && o.status === "shared" && <Pill k="k_note">Updated (version {o.version})</Pill>}</div>
                    <OptionDoc o={o} sceneLabel={t.scene_label} />
                    {reviewable && o.status !== "not_selected" && o.status !== "changes" && (
                      <div className="optcard-actions">
                        <button className="btn primary" onClick={() => { setAct({ kind: "approve", o }); setText(""); }}><Icon.check /> Approve {o.label}</button>
                        <button className="btn" onClick={() => { setAct({ kind: "changes", o }); setText(""); }}><Icon.edit /> Request changes</button>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
            <div className="card" style={{ marginTop: 16 }}>
              <h3>Messages</h3>
              <Thread comments={p.comments.filter((c) => c.slot_id === slot.id || (!c.slot_id))} placeholder="Ask a question or leave a note for our team"
                onPost={(text) => desk.post<Project>(`/projects/${p.id}/slots/${slot.id}/feedback`, { text, kind: "comment" }).then(setP)} />
            </div>
          </section>
        </div>
      )}

      {act && <Modal title={act.kind === "approve" ? `Approve ${act.o.label} for ${slot.title}?` : `What would you like changed in ${act.o.label}?`} onClose={() => setAct(null)}
        actions={<><button className="btn ghost" onClick={() => setAct(null)}>Cancel</button><button className="btn primary" disabled={busy || (act.kind === "changes" && !text.trim())} onClick={submit}>{busy ? <Spinner /> : act.kind === "approve" ? "Approve script" : "Send feedback"}</button></>}>
        <p className="muted">{act.kind === "approve" ? "We'll start production on this script. Changing it after approval may affect the timeline." : "The more specific, the better: which scene or line, and what you'd like instead."}</p>
        <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder={act.kind === "approve" ? "Add a note for our team (optional)" : "e.g. Scene 2: make the hook shorter. Use 'Order now' instead of 'Shop now'."} />
      </Modal>}
      {brief && <Modal wide title="Brief" onClose={() => setBrief(false)} actions={<button className="btn" onClick={() => setBrief(false)}>Close</button>}><BriefView cat={catalog} p={p} compact /></Modal>}
    </>
  );
}
