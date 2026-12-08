// Brief Desk: client briefs → script options → client approval → production. Lives at /desk, separate from the
// ScriptStudio pages (own sign-in, own data); shares only the look and the UI kit.
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ErrorBoundary, Icon, IstTime, Menu, PageSkeleton, Spinner, ThemeButton, useToast } from "../components/ui";
import logoUrl from "../assets/logo.svg";
import { Catalog, desk, getToken, Me, ROLE_LABEL, setToken } from "./api";
import Overview from "./pages/Overview";
import NewBrief from "./pages/NewBrief";
import ProjectPage from "./pages/ProjectPage";
import ProductionBoard from "./pages/ProductionBoard";
import Clients from "./pages/Clients";
import People from "./pages/People";
import ClientHome from "./pages/ClientHome";
import ClientProject from "./pages/ClientProject";
import "./desk.css";

interface Ctx { me: Me; catalog: Catalog; signOut: () => void }
const DeskCtx = createContext<Ctx | null>(null);
export const useDesk = () => useContext(DeskCtx)!;

export default function DeskApp() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState("");
  const loc = useLocation();

  const load = useCallback(async () => {
    setError("");
    try {
      const cat = await desk.get<Catalog>("/catalog");
      setCatalog(cat);
      setMe(getToken() ? await desk.get<Me>("/me").catch(() => null) : null);
    } catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { document.title = "Brief Desk · ScriptStudio"; }, [loc.pathname]);
  useEffect(() => {
    const out = () => { setToken(""); setMe(null); };
    window.addEventListener("desk:signedout", out);
    return () => window.removeEventListener("desk:signedout", out);
  }, []);

  const signIn = (token: string, user: Me) => { setToken(token); setMe(user); };
  const signOut = () => { setToken(""); setMe(null); };

  if (error) return <div className="center"><div className="card empty" style={{ maxWidth: 440 }}><h2>Can't reach the Brief Desk</h2><p>{error}</p><button className="btn primary" onClick={load}>Try again</button></div></div>;
  if (!catalog || me === undefined) return <div className="center"><Spinner /></div>;
  if (loc.pathname.startsWith("/desk/join")) return <JoinLink onIn={signIn} />;
  if (!me) return <SignIn onIn={signIn} />;
  return (
    <DeskCtx.Provider value={{ me, catalog, signOut }}>
      <Shell />
    </DeskCtx.Provider>
  );
}

function Shell() {
  const { me, signOut } = useDesk();
  const loc = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  const nav = me.role === "client"
    ? [{ to: "/desk", label: "My projects", icon: <Icon.home />, end: true }]
    : [
        { to: "/desk", label: "Overview", icon: <Icon.home />, end: true },
        ...(me.role === "admin" ? [{ to: "/desk/production", label: "Production", icon: <Icon.board />, end: false }] : []),
        { to: "/desk/clients", label: "Clients", icon: <Icon.star />, end: false },
        ...(me.role === "admin" ? [{ to: "/desk/people", label: "People", icon: <Icon.user />, end: false }] : []),
      ];
  return (
    <div className="app shell desk">
      <header className="topnav">
        <span className="logo-chip"><NavLink className="brand small" to="/desk" aria-label="Brief Desk home"><img src={logoUrl} alt="ScriptStudio by fastrr" /></NavLink></span>
        <span className="desk-tag">Brief Desk</span>
        <nav className="icon-nav desk-nav" aria-label="Brief Desk navigation">
          {nav.map((n) => <NavLink key={n.to} to={n.to} end={n.end} title={n.label}>{n.icon}<span>{n.label}</span></NavLink>)}
        </nav>
        <div className="nav-right">
          <IstTime />
          <ThemeButton />
          <Menu trigger={(toggle) => <button className="circle-btn avatar" onClick={toggle} aria-label="Account" title={me.name}><Icon.user /></button>}>
            {(close) => (<>
              <div className="menu-head"><b>{me.name}</b><small>{ROLE_LABEL[me.role]}{me.email ? ` · ${me.email}` : ""}</small></div>
              {me.role !== "client" && <a href={`${import.meta.env.BASE_URL}`} onClick={close}>Open ScriptStudio<small>The script writer, unchanged</small></a>}
              <button onClick={() => { close(); signOut(); }}>Sign out</button>
            </>)}
          </Menu>
          {me.role !== "client" && <NavLink to="/desk/briefs/new" className="btn primary nav-new"><Icon.plus /> <span>New brief</span></NavLink>}
        </div>
      </header>
      <main className="content">
        <ErrorBoundary>
          <div className="page" key={loc.pathname}>
            <Routes>
              {me.role === "client" ? (<>
                <Route index element={<ClientHome />} />
                <Route path="p/:id" element={<ClientProject />} />
              </>) : (<>
                <Route index element={<Overview />} />
                <Route path="briefs/new" element={<NewBrief />} />
                <Route path="p/:id" element={<ProjectPage />} />
                <Route path="clients" element={<Clients />} />
                {me.role === "admin" && <Route path="production" element={<ProductionBoard />} />}
                {me.role === "admin" && <Route path="people" element={<People />} />}
              </>)}
              <Route path="*" element={<Navigate to="/desk" replace />} />
            </Routes>
          </div>
        </ErrorBoundary>
      </main>
      <nav className="tabbar" aria-label="Brief Desk navigation">
        {nav.map((n) => <NavLink key={n.to} to={n.to} end={n.end}>{n.icon}<span>{n.label}</span></NavLink>)}
        {me.role !== "client" && <NavLink to="/desk/briefs/new" className="tab-new" aria-label="New brief"><Icon.plus /></NavLink>}
      </nav>
    </div>
  );
}

// ------------------------------------------------------------------ sign-in

function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="desk-auth">
      <div className="desk-auth-card card">
        <div className="logo-chip" style={{ width: "fit-content" }}><img src={logoUrl} alt="ScriptStudio by fastrr" style={{ width: 120 }} /></div>
        <div className="eyebrow" style={{ marginTop: 22 }}><Icon.shield /> Brief Desk</div>
        {children}
      </div>
      <div className="desk-auth-side">
        <h1 className="display-sm">From client brief to <mark className="hl">approved script</mark>, without the back-and-forth.</h1>
        <ol className="desk-flow">
          <li><b>Brief</b><span>Sales / KAM collects everything the creative type needs.</span></li>
          <li><b>Scripts</b><span>The creative team writes several options per deliverable.</span></li>
          <li><b>Approval</b><span>The client compares, comments and approves in one place.</span></li>
          <li><b>Production</b><span>Approved scripts land in the production bucket, ready to assign.</span></li>
        </ol>
      </div>
    </div>
  );
}

function SignIn({ onIn }: { onIn: (t: string, u: Me) => void }) {
  const [mode, setMode] = useState<"login" | "setup">("login");
  const [state, setState] = useState<{ needs_setup: boolean; passcode_required: boolean } | null>(null);
  const [f, setF] = useState({ email: "", password: "", name: "", passcode: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { desk.get<{ needs_setup: boolean; passcode_required: boolean }>("/auth/state").then((s) => { setState(s); if (s.needs_setup) setMode("setup"); }).catch(() => {}); }, []);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const r = mode === "login"
        ? await desk.post<{ token: string; user: Me }>("/auth/login", { email: f.email, password: f.password })
        : await desk.post<{ token: string; user: Me }>("/auth/setup", f);
      onIn(r.token, r.user);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <AuthFrame>
      <h2 style={{ fontSize: 24, margin: "4px 0 6px" }}>{mode === "login" ? "Sign in" : "Create a Creative Admin account"}</h2>
      <p className="muted small" style={{ margin: 0 }}>
        {mode === "login" ? "For the creative team and Sales / KAM. Clients: open the private review link your account manager sent you."
          : state?.passcode_required ? "Use the ScriptStudio admin passcode. Admins then add KAMs and other team members." : "This first account becomes the Creative Admin."}
      </p>
      <form onSubmit={go}>
        {mode === "setup" && <label className="field"><span className="label">Your name</span><input type="text" value={f.name} onChange={set("name")} required autoComplete="name" /></label>}
        <label className="field"><span className="label">Work email</span><input type="text" inputMode="email" value={f.email} onChange={set("email")} required autoComplete="username" /></label>
        <label className="field"><span className="label">Password{mode === "setup" && <em>at least 8 characters</em>}</span><input type="password" value={f.password} onChange={set("password")} required minLength={mode === "setup" ? 8 : 1} autoComplete={mode === "login" ? "current-password" : "new-password"} /></label>
        {mode === "setup" && state?.passcode_required && <label className="field"><span className="label">Admin passcode</span><input type="password" value={f.passcode} onChange={set("passcode")} required /></label>}
        {err && <p className="desk-err" role="alert">{err}</p>}
        <button className="btn primary block lg" style={{ marginTop: 20 }} disabled={busy}>{busy ? <Spinner /> : mode === "login" ? "Sign in" : "Create account"}</button>
      </form>
      <button className="btn ghost sm" style={{ marginTop: 12 }} onClick={() => { setMode(mode === "login" ? "setup" : "login"); setErr(""); }}>
        {mode === "login" ? "Creative Admin? Set up with the admin passcode" : "I already have an account"}
      </button>
    </AuthFrame>
  );
}

function JoinLink({ onIn }: { onIn: (t: string, u: Me) => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [err, setErr] = useState("");
  useEffect(() => {
    const key = decodeURIComponent(window.location.hash.slice(1));
    if (!key) { setErr("This link is incomplete. Copy the whole link from the message and try again."); return; }
    desk.post<{ token: string; user: Me }>("/auth/client-link", { key })
      .then((r) => { onIn(r.token, r.user); history.replaceState(null, "", window.location.pathname); toast(`Welcome, ${r.user.name}`, "ok"); nav("/desk", { replace: true }); })
      .catch((e) => setErr((e as Error).message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AuthFrame>
      {err ? <><h2 style={{ fontSize: 22 }}>This link didn't work</h2><p className="muted">{err}</p></> : <><h2 style={{ fontSize: 22 }}>Opening your projects…</h2><PageSkeleton /></>}
    </AuthFrame>
  );
}
