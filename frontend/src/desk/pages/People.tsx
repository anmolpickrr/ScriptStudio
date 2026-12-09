import { useEffect, useState } from "react";
import { Icon, Modal, PageSkeleton, Spinner, useToast } from "../../components/ui";
import { desk, DeskUser, Role, ROLE_HELP, ROLE_LABEL, TeamMember } from "../api";
import { useDesk } from "../DeskApp";

const SKILLS = ["Designer", "Video editor", "Content writer", "Motion designer", "AI artist", "Creative director", "Other"];
const TEAM_ROLES = Object.keys(ROLE_HELP) as Exclude<Role, "client">[];
const inviteUrl = (key: string) => `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/$/, "")}/desk/invite#${key}`;

export default function People() {
  const { me } = useDesk();
  const toast = useToast();
  const [users, setUsers] = useState<DeskUser[] | null>(null);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [uq, setUq] = useState("");
  const [edit, setEdit] = useState<DeskUser | "new" | null>(null);
  const [link, setLink] = useState<{ name: string; url: string; reset: boolean } | null>(null);
  const [member, setMember] = useState({ name: "", skill: "Designer" });
  const load = () => { desk.get<DeskUser[]>("/users").then(setUsers); desk.get<TeamMember[]>("/team").then(setTeam); };
  useEffect(load, []);
  if (!users) return <PageSkeleton />;
  const addMember = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await desk.post("/team", { ...member, active: true }); setMember({ name: "", skill: member.skill }); load(); toast(`${member.name.trim()} added to the team`, "ok"); } catch (x) { toast((x as Error).message, "error"); }
  };
  const sendLink = async (u: DeskUser) => {
    try { const r = await desk.post<{ invite_key: string }>(`/users/${u.id}/invite`); setLink({ name: u.name, url: inviteUrl(r.invite_key), reset: !u.invited }); load(); }
    catch (x) { toast((x as Error).message, "error"); }
  };
  const lockedOwner = (u: DeskUser) => u.owner && !me.owner;
  return (
    <>
      <div className="page-head"><div className="grow"><div className="eyebrow">Admin</div><h1>People & permissions</h1>
        <p>Invite your team and choose what each person can do. Clients don't need an account. They use the review link from the Clients page.</p></div>
        <button className="btn primary sm" onClick={() => setEdit("new")}><Icon.plus /> Invite someone</button></div>

      <div className="grid-people">
        <section className="card">
          <div className="sec-row"><h2>Team accounts <span className="badge count">{users.length}</span></h2>
            <label className="dsearch" style={{ maxWidth: 260 }}><Icon.search /><input type="search" value={uq} onChange={(e) => setUq(e.target.value)} placeholder="Search name, email or role" aria-label="Search people" /></label></div>
          <details className="roles-details small muted"><summary>What each role can do</summary><ul className="roles-help plain">{TEAM_ROLES.map((r) => <li key={r}><b>{ROLE_LABEL[r]}:</b> {ROLE_HELP[r]}</li>)}</ul></details>
          <div className="dtable-scroll" style={{ margin: "8px -16px -14px" }}><table className="dtable">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th aria-label="Actions" /></tr></thead>
            <tbody>{users.filter((u) => { const ql = uq.trim().toLowerCase(); return !ql || `${u.name} ${u.email} ${ROLE_LABEL[u.role]}`.toLowerCase().includes(ql); }).map((u) => (
              <tr key={u.id}>
                <td><span className="dt-main">{u.name}</span>{u.id === me.id && <small>you</small>}</td>
                <td className="dt-sub">{u.email}</td>
                <td>{u.owner && <span className="role-tag r-owner">Main admin</span>} <span className={`role-tag r-${u.role}`}>{ROLE_LABEL[u.role]}</span></td>
                <td className="dt-sub">{!u.active ? "No access" : u.invited ? "Invite sent" : "Active"}</td>
                <td className="dt-act">{!lockedOwner(u) && <>
                  <button className="btn ghost xs" onClick={() => sendLink(u)} title={u.invited ? "New invite link" : "Password reset link"} aria-label={u.invited ? `New invite link for ${u.name}` : `Password reset link for ${u.name}`}><Icon.link /></button>
                  <button className="btn ghost xs" onClick={() => setEdit(u)} aria-label={`Edit ${u.name}`}><Icon.edit /></button>
                </>}</td>
              </tr>))}</tbody>
          </table></div>
        </section>
        <section className="card">
          <h2>Production team</h2><p className="hint">The designers, editors and writers you assign work to. They don't need an account.</p>
          <form className="row" onSubmit={addMember} style={{ marginTop: 12, flexWrap: "nowrap" }}>
            <input type="text" placeholder="Name" value={member.name} onChange={(e) => setMember({ ...member, name: e.target.value })} required aria-label="Team member name" />
            <select value={member.skill} onChange={(e) => setMember({ ...member, skill: e.target.value })} style={{ width: 170 }} aria-label="Skill">{SKILLS.map((s) => <option key={s}>{s}</option>)}</select>
            <button className="btn primary" style={{ flexShrink: 0 }}>Add</button>
          </form>
          <ul className="plist">{team.map((m) => (
            <li key={m.id} className={m.active ? "" : "off"}><span className="grow"><b>{m.name}</b><small>{m.skill}</small></span>
              <button className="btn ghost xs" onClick={() => desk.put(`/team/${m.id}`, { ...m, active: !m.active }).then(load)}>{m.active ? "Mark as away" : "Mark as available"}</button></li>))}</ul>
        </section>
      </div>
      {edit && <UserModal u={edit === "new" ? undefined : edit} onClose={() => setEdit(null)}
        onSaved={(u) => { setEdit(null); load(); if (u?.invite_key) setLink({ name: u.name, url: inviteUrl(u.invite_key), reset: false }); }} />}
      {link && <LinkModal {...link} onClose={() => setLink(null)} />}
    </>
  );
}

function LinkModal({ name, url, reset, onClose }: { name: string; url: string; reset: boolean; onClose: () => void }) {
  const toast = useToast();
  const copy = () => navigator.clipboard.writeText(url).then(() => toast("Link copied", "ok"), () => toast("Couldn't copy. Select the link and copy it.", "error"));
  return (
    <Modal title={reset ? `Password reset link for ${name}` : `Invite link for ${name}`} onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Done</button><button className="btn primary" onClick={copy}><Icon.copy /> Copy link</button></>}>
      <p className="muted">Send this to {name.split(" ")[0]} on WhatsApp or email. They open it, choose a password and they're in. It works once and expires in 14 days.{reset ? " Their current password keeps working until they use it." : ""}</p>
      <div className="linkbox"><input type="text" readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Invite link" /></div>
    </Modal>
  );
}

function UserModal({ u, onClose, onSaved }: { u?: DeskUser; onClose: () => void; onSaved: (u?: DeskUser) => void }) {
  const { me } = useDesk();
  const toast = useToast();
  const [f, setF] = useState({ name: u?.name || "", email: u?.email || "", role: (u?.role || "kam") as Exclude<Role, "client">, password: "", active: u?.active ?? true });
  const [setPw, setSetPw] = useState(false);
  const [busy, setBusy] = useState(false);
  const fixed = !!u?.owner || u?.id === me.id;
  const save = async () => {
    setBusy(true);
    try {
      const r = u ? await desk.put<DeskUser>(`/users/${u.id}`, f) : await desk.post<DeskUser>("/users", f);
      toast(u ? "Changes saved" : r.invite_key ? "Invite ready. Copy the link and send it." : `Account created. Send ${f.name.split(" ")[0] || "them"} their password.`, "ok");
      onSaved(r);
    } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  return (
    <Modal title={u ? `Edit ${u.name}` : "Invite someone"} onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={busy || !f.name.trim() || !f.email.trim()}>{busy ? <Spinner /> : u ? "Save" : setPw ? "Create account" : "Create invite"}</button></>}>
      <div className="grid2">
        <label className="field"><span className="label">Name</span><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></label>
        <label className="field"><span className="label">Work email</span><input type="text" inputMode="email" value={f.email} disabled={!!u?.owner} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
      </div>
      <div className="field"><span className="label">Role{fixed && <em>{u?.owner ? "the main admin is always an admin" : "you can't change your own role"}</em>}</span>
        <div className="rolepick" role="radiogroup" aria-label="Role">{TEAM_ROLES.map((r) => (
          <button type="button" key={r} role="radio" aria-checked={f.role === r} className={f.role === r ? "on" : ""} disabled={fixed && r !== f.role} onClick={() => setF({ ...f, role: r })}>
            <b>{ROLE_LABEL[r]}</b><small>{ROLE_HELP[r]}</small></button>))}</div></div>
      {u ? <label className="field"><span className="label">New password<em>leave blank to keep the current one</em></span><input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        : setPw ? <label className="field"><span className="label">Password<em>at least 8 characters</em></span><input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        : <p className="hint" style={{ marginTop: 14 }}>You'll get an invite link to send. They choose their own password. <button type="button" className="linkbtn" onClick={() => setSetPw(true)}>Set a password instead</button></p>}
      {u && !fixed && <label className="row small" style={{ marginTop: 14 }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Can sign in (untick to remove access)</label>}
    </Modal>
  );
}
