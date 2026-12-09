import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Icon, Modal, PageSkeleton, Spinner, timeAgo, useToast } from "../../components/ui";
import { Client, desk } from "../api";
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

export function ClientLinkButton({ c, onMade, small }: { c: Client; onMade?: () => void; small?: boolean }) {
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
    <button className={`btn ${small ? "xs" : "sm"}`} onClick={make} disabled={busy} title={c.has_link ? "New review link" : "Get review link"}>{busy ? <Spinner /> : <Icon.link />} {small ? "Link" : c.has_link ? "New review link" : "Get review link"}</button>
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
  const [edit, setEdit] = useState<Client | "new" | null>(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"name" | "open" | "last">("name");
  const load = () => { desk.get<Client[]>("/clients").then(setClients); };
  useEffect(load, []);
  if (!clients) return <PageSkeleton />;
  const ql = q.trim().toLowerCase();
  const rows = clients.filter((c) => !ql || [c.name, c.category, c.contact_name, c.contact_email, c.contact_phone].some((v) => v?.toLowerCase().includes(ql)))
    .sort((a, b) => sort === "name" ? a.name.localeCompare(b.name) : sort === "open" ? (b.stats?.open ?? 0) - (a.stats?.open ?? 0) : (b.stats?.last || "").localeCompare(a.stats?.last || ""));
  return (
    <>
      <div className="page-head compact"><div className="grow"><h1>Clients</h1><p>{clients.length.toLocaleString("en-IN")} brand{clients.length === 1 ? "" : "s"}, their contacts and their private review links.</p></div>
        <button className="btn primary sm" onClick={() => setEdit("new")}><Icon.plus /> Add client</button></div>
      {clients.length === 0 ? <Empty title="No clients yet"><p>Add your first client to start a brief for them.</p></Empty> : (
        <div className="card dtable-wrap">
          <div className="dtable-tools">
            <label className="dsearch"><Icon.search /><input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search brand, contact, email or phone" aria-label="Search clients" /></label>
            <select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort"><option value="name">Name A–Z</option><option value="open">Most open orders</option><option value="last">Recently active</option></select>
            <span className="small muted">{rows.length.toLocaleString("en-IN")} shown</span>
          </div>
          <div className="dtable-scroll"><table className="dtable">
            <thead><tr><th>Brand</th><th>Contact</th><th className="num">Orders</th><th className="num">Open</th><th className="num">With client</th><th>Last activity</th><th aria-label="Actions" /></tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c.id}>
                <td><Link to={`/desk?client=${c.id}`} className="dt-main">{c.name}</Link>{c.category && <small>{c.category}</small>}</td>
                <td className="dt-sub">{[c.contact_name, c.contact_email, c.contact_phone].filter(Boolean).join(" · ") || "—"}</td>
                <td className="num">{c.stats?.orders ?? 0}</td><td className="num">{c.stats?.open ?? 0}</td>
                <td className="num">{c.stats?.review ? <b className="dt-warn">{c.stats.review}</b> : 0}</td>
                <td className="dt-sub">{c.stats?.last ? timeAgo(c.stats.last) : "—"}</td>
                <td className="dt-act">
                  <Link className="btn xs" to={`/desk/briefs/new?client=${c.id}`} title="New brief"><Icon.plus /> Brief</Link>
                  <ClientLinkButton c={c} onMade={load} small />
                  <button className="btn xs ghost" onClick={() => setEdit(c)} aria-label={`Edit ${c.name}`}><Icon.edit /></button>
                </td>
              </tr>))}
              {!rows.length && <tr><td colSpan={7} className="dt-empty">No clients match “{q}”. <button className="linkbtn" onClick={() => setQ("")}>Clear search</button></td></tr>}
            </tbody>
          </table></div>
        </div>
      )}
      {edit && <Modal title={edit === "new" ? "Add a client" : `Edit ${edit.name}`} onClose={() => setEdit(null)} actions={null}>
        <ClientForm initial={edit === "new" ? undefined : edit} onDone={(c) => { setEdit(null); if (c) load(); }} />
      </Modal>}
    </>
  );
}
