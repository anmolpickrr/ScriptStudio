import { useEffect, useState } from "react";
import { Icon, Modal, PageSkeleton, Spinner, useToast } from "../../components/ui";
import { desk, DeskUser, ROLE_LABEL, TeamMember } from "../api";
import { useDesk } from "../DeskApp";

const SKILLS = ["Designer", "Video editor", "Content writer", "Motion designer", "AI artist", "Creative director", "Other"];

export default function People() {
  const { me } = useDesk();
  const toast = useToast();
  const [users, setUsers] = useState<DeskUser[] | null>(null);
  const [team, setTeam] = useState<TeamMember[]>([]);
  const [edit, setEdit] = useState<DeskUser | "new" | null>(null);
  const [member, setMember] = useState({ name: "", skill: "Designer" });
  const load = () => { desk.get<DeskUser[]>("/users").then(setUsers); desk.get<TeamMember[]>("/team").then(setTeam); };
  useEffect(load, []);
  if (!users) return <PageSkeleton />;
  const addMember = async (e: React.FormEvent) => {
    e.preventDefault();
    try { await desk.post("/team", { ...member, active: true }); setMember({ name: "", skill: member.skill }); load(); toast(`${member.name.trim()} added to the team`, "ok"); } catch (x) { toast((x as Error).message, "error"); }
  };
  return (
    <>
      <div className="page-head"><div className="grow"><div className="eyebrow">Creative admin</div><h1>People</h1>
        <p>Who can sign in, and who you assign production work to. Clients don't need an account. They use the review link from the Clients page.</p></div>
        <button className="btn primary" onClick={() => setEdit("new")}><Icon.plus /> Add team account</button></div>

      <div className="grid2 top">
        <section className="card">
          <h2>Team accounts</h2>
          <div className="roles-help small muted"><b>Creative admins</b> see everything, write and send scripts, and run production. <b>Account managers</b> add clients, write briefs and follow approvals.</div>
          <ul className="plist">{users.map((u) => (
            <li key={u.id}><span className="grow"><b>{u.name}</b>{u.id === me.id && <small> (you)</small>}<small>{u.email}</small></span>
              <span className={`role-tag r-${u.role}`}>{ROLE_LABEL[u.role]}</span>{!u.active && <span className="chip-meta">No access</span>}
              <button className="btn ghost sm" onClick={() => setEdit(u)}><Icon.edit /></button></li>))}</ul>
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
              <button className="btn ghost sm" onClick={() => desk.put(`/team/${m.id}`, { ...m, active: !m.active }).then(load)}>{m.active ? "Mark as away" : "Mark as available"}</button></li>))}</ul>
        </section>
      </div>
      {edit && <UserModal u={edit === "new" ? undefined : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </>
  );
}

function UserModal({ u, onClose, onSaved }: { u?: DeskUser; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ name: u?.name || "", email: u?.email || "", role: u?.role || "kam", password: "", active: u?.active ?? true });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try { u ? await desk.put(`/users/${u.id}`, f) : await desk.post("/users", f); toast(u ? "Changes saved" : `Account created. Send ${f.name.split(" ")[0] || "them"} their email and password so they can sign in.`, "ok"); onSaved(); }
    catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  return (
    <Modal title={u ? `Edit ${u.name}` : "Add a team account"} onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={busy}>{busy ? <Spinner /> : "Save"}</button></>}>
      <div className="grid2">
        <label className="field"><span className="label">Name</span><input type="text" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field"><span className="label">Email</span><input type="text" inputMode="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className="field"><span className="label">Role</span><select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as "admin" | "kam" })}><option value="kam">Account manager</option><option value="admin">Creative admin</option></select></label>
        <label className="field"><span className="label">{u ? "New password" : "Password"}<em>{u ? "leave blank to keep the current one" : "at least 8 characters"}</em></span><input type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
      </div>
      {u && <label className="row small" style={{ marginTop: 14 }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Can sign in (untick to remove access)</label>}
    </Modal>
  );
}
