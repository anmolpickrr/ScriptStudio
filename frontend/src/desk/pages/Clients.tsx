import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Icon, Modal, PageSkeleton, Spinner, useToast } from "../../components/ui";
import { Client, desk, Project } from "../api";
import { Empty } from "../components";

export function clientLinkUrl(key: string) {
  return `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/desk/join#${encodeURIComponent(key)}`;
}

export function ClientForm({ initial, onDone }: { initial?: Client; onDone: (c?: Client) => void }) {
  const toast = useToast();
  const [f, setF] = useState<Client>(initial || { id: "", name: "", website: "", category: "", contact_name: "", contact_email: "", contact_phone: "", notes: "" });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof Client) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      const body = { name: f.name, website: f.website, category: f.category, contact_name: f.contact_name, contact_email: f.contact_email, contact_phone: f.contact_phone, notes: f.notes };
      const c = initial ? await desk.put<Client>(`/clients/${initial.id}`, body) : await desk.post<Client>("/clients", body);
      toast(initial ? "Changes saved" : `${c.name} added`, "ok"); onDone(c);
    } catch (x) { toast((x as Error).message, "error"); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save}>
      <div className="grid2">
        <label className="field"><span className="label">Brand name<span className="req">*</span></span><input type="text" required value={f.name} onChange={set("name")} autoFocus /></label>
        <label className="field"><span className="label">Website</span><input type="url" value={f.website} onChange={set("website")} placeholder="https://" /></label>
        <label className="field"><span className="label">Contact person <em>usually the approver</em></span><input type="text" value={f.contact_name} onChange={set("contact_name")} /></label>
        <label className="field"><span className="label">Category</span><input type="text" value={f.category} onChange={set("category")} placeholder="e.g. Wellness" /></label>
        <label className="field"><span className="label">Contact email</span><input type="text" inputMode="email" value={f.contact_email} onChange={set("contact_email")} /></label>
        <label className="field"><span className="label">Phone or WhatsApp</span><input type="text" value={f.contact_phone} onChange={set("contact_phone")} /></label>
      </div>
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 16 }}>
        <button type="button" className="btn ghost" onClick={() => onDone()}>Cancel</button>
        <button className="btn primary" disabled={busy}>{busy ? <Spinner /> : "Save client"}</button>
      </div>
    </form>
  );
}

export function ClientLinkButton({ c, onMade }: { c: Client; onMade?: () => void }) {
  const toast = useToast();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const make = async () => {
    if (c.has_link && !window.confirm(`Create a new review link for ${c.name}? The current link will stop working.`)) return;
    setBusy(true);
    try { const r = await desk.post<{ key: string }>(`/clients/${c.id}/link`); setLink(clientLinkUrl(r.key)); onMade?.(); }
    catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  return (<>
    <button className="btn sm" onClick={make} disabled={busy}>{busy ? <Spinner /> : <Icon.link />} {c.has_link ? "New review link" : "Get review link"}</button>
    {link && (
      <Modal title={`Review link for ${c.name}`} onClose={() => setLink("")} actions={<button className="btn primary" onClick={() => navigator.clipboard?.writeText(link).then(() => toast("Link copied", "ok"), () => toast("Your browser blocked copying. Select the link and copy it.", "error"))}><Icon.copy /> Copy link</button>}>
        <p className="muted">Send this link to {c.contact_name || "the client"}. It opens {c.name}'s projects so they can review and approve scripts, with no password needed.</p>
        <input type="text" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Review link" />
        <p className="hint">Copy it now. For security, we can't show this link again. You can always create a new one.</p>
      </Modal>
    )}
  </>);
}

export default function Clients() {
  const [clients, setClients] = useState<Client[] | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [edit, setEdit] = useState<Client | "new" | null>(null);
  const load = () => { desk.get<Client[]>("/clients").then(setClients); desk.get<Project[]>("/projects").then(setProjects); };
  useEffect(load, []);
  if (!clients) return <PageSkeleton />;
  return (
    <>
      <div className="page-head"><div className="grow"><h1>Clients</h1><p>Your brands, their contacts and their private review links.</p></div>
        <button className="btn primary" onClick={() => setEdit("new")}><Icon.plus /> Add client</button></div>
      {clients.length === 0 ? <Empty title="No clients yet"><p>Add your first client to start a brief for them.</p></Empty> : (
        <div className="clientgrid">
          {clients.map((c) => {
            const ps = projects.filter((p) => p.client_id === c.id);
            const waiting = ps.reduce((a, p) => a + p.summary.client_review, 0);
            return (
              <div className="card clientcard" key={c.id}>
                <div className="row"><b className="grow" style={{ fontSize: 16 }}>{c.name}</b>{c.category && <span className="chip-meta">{c.category}</span>}</div>
                <p className="small muted" style={{ margin: "6px 0 12px" }}>{[c.contact_name, c.contact_email, c.contact_phone].filter(Boolean).join(" · ") || "No contact details yet"}</p>
                <p className="small" style={{ margin: "0 0 12px" }}>{ps.length} project{ps.length !== 1 ? "s" : ""}{waiting ? <> · <b>{waiting} pending approval</b></> : null}</p>
                <div className="row">
                  <Link className="btn sm primary" to={`/desk/briefs/new?client=${c.id}`}><Icon.plus /> New brief</Link>
                  <ClientLinkButton c={c} onMade={load} />
                  <button className="btn sm ghost" onClick={() => setEdit(c)}><Icon.edit /> Edit</button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {edit && <Modal title={edit === "new" ? "Add a client" : `Edit ${edit.name}`} onClose={() => setEdit(null)} actions={null}>
        <ClientForm initial={edit === "new" ? undefined : edit} onDone={(c) => { setEdit(null); if (c) load(); }} />
      </Modal>}
    </>
  );
}
