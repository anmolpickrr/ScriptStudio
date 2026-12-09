// Brief Desk: client briefs → script options → client approval → production. Lives at /desk, separate from the
// ScriptStudio pages (own sign-in, own data); shares only the look and the UI kit.
import { createContext, CSSProperties, FormEvent, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ErrorBoundary, Icon, Menu, PageSkeleton, Spinner, ThemeButton, useToast } from "../components/ui";
import { can, Catalog, desk, getToken, Me, OrderPage, ROLE_LABEL, setToken } from "./api";
import Orders from "./pages/Orders";
import Reports, { ActivityPage } from "./pages/Reports";
import NewBrief from "./pages/NewBrief";
import ProjectPage from "./pages/ProjectPage";
import ProductionBoard from "./pages/ProductionBoard";
import Clients from "./pages/Clients";
import People from "./pages/People";
import ClientHome from "./pages/ClientHome";
import ClientProject from "./pages/ClientProject";
import { DeskLoader, Mark, useDeskChrome } from "./Mark";
import { Avatar, useIndicator } from "./components";
import "./theme.css";
import "./desk.css";

interface Ctx { me: Me; catalog: Catalog; signOut: () => void }
const DeskCtx = createContext<Ctx | null>(null);
export const useDesk = () => useContext(DeskCtx)!;

export default function DeskApp() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState("");
  const loc = useLocation();
  useDeskChrome();

  const [slow, setSlow] = useState(false);
  const load = useCallback(async () => {
    setError(""); setSlow(false);
    const t = setTimeout(() => setSlow(true), 4000);
    try {
      // the free server sleeps when idle and can take up to a minute to answer the first request
      for (let i = 0; ; i++) {
        try { setCatalog(await desk.get<Catalog>("/catalog")); break; }
        catch (e) { if (i >= 5) throw e; await new Promise((r) => setTimeout(r, 5000)); }
      }
      setMe(getToken() ? await desk.get<Me>("/me").catch(() => null) : null);
    } catch (e) { setError((e as Error).message); } finally { clearTimeout(t); }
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

  if (error) return <DeskLoader><b>We can't reach Brief Desk</b>{error} If the server was asleep, it may need another minute.<div style={{ marginTop: 14 }}><button className="btn primary" onClick={load}>Try again</button></div></DeskLoader>;
  if (!catalog || me === undefined) return <DeskLoader>{slow && <><b>Waking up the server…</b>The free plan sleeps when no one is using it. This can take up to a minute.</>}</DeskLoader>;
  if (loc.pathname.startsWith("/desk/join")) return <JoinLink onIn={signIn} />;
  if (loc.pathname.startsWith("/desk/invite")) return <InviteAccept onIn={signIn} />;
  if (!me) return <SignIn onIn={signIn} />;
  return (
    <DeskCtx.Provider value={{ me, catalog, signOut }}>
      <Shell />
    </DeskCtx.Provider>
  );
}

type NavItem = { to: string; label: string; short?: string; icon: React.ReactNode; end?: boolean; badge?: number };

function Shell() {
  const { me, signOut } = useDesk();
  const loc = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [loc.pathname]);
  // live counts for the sidebar badges (one indexed query, refreshed on navigation and every minute)
  const [counts, setCounts] = useState<OrderPage["counts"]>({});
  const [mineCounts, setMineCounts] = useState<OrderPage["counts"]>({});
  useEffect(() => {
    if (me.role === "client") return;
    const get = () => {
      desk.get<OrderPage>("/orders?size=1").then((d) => setCounts(d.counts)).catch(() => {});
      if (me.role === "kam") desk.get<OrderPage>("/orders?size=1&mine=true").then((d) => setMineCounts(d.counts)).catch(() => {});
    };
    get(); const t = setInterval(get, 60_000); return () => clearInterval(t);
  }, [loc.pathname, me.role]);
  const c = (o: OrderPage["counts"], ...k: (keyof OrderPage["counts"])[]) => k.reduce((a, x) => a + (o[x] || 0), 0);
  const myBadge = me.role === "kam" ? c(mineCounts, "draft", "needs_info", "changes") : me.role === "writer" ? c(counts, "scripting", "changes")
    : me.role === "production" ? c(counts, "ready") : c(counts, "needs_info", "scripting", "changes", "ready");
  const groups: [string, NavItem[]][] = me.role === "client"
    ? [["", [{ to: "/desk", label: "Projects", icon: <Icon.home />, end: true }]]]
    : [
        ["Workspace", [
          { to: "/desk/my", label: "My work", icon: <Icon.inbox />, badge: myBadge },
          { to: "/desk", label: "Briefs", icon: <Icon.grid />, end: true },
          ...(me.role !== "production" ? [{ to: "/desk/scripts", label: "Scripts", icon: <Icon.doc />, badge: c(counts, "changes") }] : []),
          ...(can(me, "production") || can(me, "scripts") ? [{ to: "/desk/production", label: "Production", icon: <Icon.board />, badge: c(counts, "ready") }] : []),
        ]],
        ["Insights", [
          { to: "/desk/reports", label: "Reports", icon: <Icon.chart /> },
          ...(can(me, "clients") ? [{ to: "/desk/clients", label: "Clients", icon: <Icon.star /> }] : []),
        ]],
        ...(can(me, "people") ? [["Admin", [
          { to: "/desk/people", label: "People & access", short: "People", icon: <Icon.shield /> },
          { to: "/desk/activity", label: "Activity", icon: <Icon.pulse /> },
        ]] as [string, NavItem[]]] : []),
      ];
  const flat = groups.flatMap(([, g]) => g);
  const side = me.role !== "client";
  const nav = useNavigate();
    const tabRef = useRef<HTMLElement>(null);
  // the rail is icons only; the active icon sits in a round notch cut into the rail's edge, which slides between links
  const asideRef = useRef<HTMLElement>(null);
  // the rail can also be expanded to show names; the choice is remembered
  const [full, setFullState] = useState(() => localStorage.getItem("desk:rail") === "full");
  const setFull = (v: boolean) => { setFullState(v); localStorage.setItem("desk:rail", v ? "full" : "mini"); };
  useEffect(() => {
    document.documentElement.classList.toggle("desk-rail-full", side && full);
    return () => document.documentElement.classList.remove("desk-rail-full");
  }, [side, full]);
  const [notch, setNotch] = useState<{ y: number; on: boolean; first: boolean }>({ y: 0, on: false, first: true });
  useLayoutEffect(() => {
    const a = asideRef.current;
    if (!a) return;
    const place = () => {
      const t = a.querySelector<HTMLElement>("a.drail-item.active, a.drail-new.active");
      if (!t) { setNotch((n) => ({ ...n, on: false })); return; }
      const b = a.getBoundingClientRect(), r = t.getBoundingClientRect();
      setNotch((n) => ({ y: r.top - b.top + r.height / 2, on: true, first: !n.on && n.first }));
    };
    place();
    const ro = new ResizeObserver(place); ro.observe(a);
    return () => ro.disconnect();
  }, [loc.pathname, side, full]);
  useEffect(() => { if (notch.first && notch.on) { const t = setTimeout(() => setNotch((n) => ({ ...n, first: false })), 50); return () => clearTimeout(t); } }, [notch]);
  const tabInd = useIndicator(tabRef, "a.active", [loc.pathname]);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(t.tagName) && !t.isContentEditable) { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, []);
  const search = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const v = searchRef.current?.value.trim() || "";
    nav(v ? `/desk?q=${encodeURIComponent(v)}` : "/desk");
    searchRef.current?.blur();
  };
  const role = me.owner ? "Main admin" : ROLE_LABEL[me.role];
  const menuBody = (close: () => void) => (<>
    <div className="menu-head"><b>{me.name}</b><small>{role}{me.email ? ` · ${me.email}` : ""}</small></div>
    {flat.filter((n) => ["/desk/clients", "/desk/people", "/desk/activity"].includes(n.to)).map((n) => <NavLink key={n.to} to={n.to} onClick={close} className="menu-nav">{n.label}</NavLink>)}
    {me.role !== "client" && <NavLink to="/new?from=desk" onClick={close}>Write Script<small>Opens ScriptStudio, the AI script writer</small></NavLink>}
    <button onClick={() => { close(); signOut(); }}>Sign out</button>
  </>);
  const account = <Menu trigger={(toggle) => <button className="circle-btn avatar" onClick={toggle} aria-label="Account" title={me.name}><Icon.user /></button>}>{menuBody}</Menu>;
  const chip = (
    <Menu trigger={(toggle) => (
      <button className="dtop-me" onClick={toggle} aria-label={`Account: ${me.name}`}>
        <Avatar name={me.name} person /><span><b>{me.name}</b><small>{role}</small></span><Icon.down />
      </button>)}>{menuBody}</Menu>
  );
  const newBrief = can(me, "briefs");
  return (
    <div className={`app shell desk ${side ? "has-side" : ""} `}>
      {side && (
        <aside ref={asideRef} className={`drail ${full ? "full" : ""} ${notch.on ? "has-notch" : ""} ${notch.first ? "no-anim" : ""}`} aria-label="Brief Desk"
          style={{ "--ny": `${notch.y}px` } as CSSProperties}>
          <span className="drail-notch" aria-hidden />
          <NavLink className="drail-logo" to="/desk" end aria-label="Brief Desk home"><Mark className="drail-mark" /></NavLink>
          {newBrief && <NavLink to="/desk/briefs/new" className="drail-new"><span className="drail-ic"><Icon.plus /></span><span className="drail-l">New brief</span><span className="drail-tip" aria-hidden>New brief</span></NavLink>}
          <nav className="drail-nav">
            {groups.map(([label, items]) => (
              <div key={label} className="drail-group" role="group" aria-label={label || undefined}>
                {label && <span className="drail-label" aria-hidden>{label}</span>}
                {items.map((n) => (
                  <NavLink key={n.to} to={n.to} end={n.end} className="drail-item">
                    <span className="drail-ic">{n.icon}</span>
                    <span className="drail-l">{n.label}</span>
                    <span className="drail-tip" aria-hidden>{n.label}</span>
                    {n.badge ? <i className="drail-badge" aria-label={`${n.badge} waiting`}>{n.badge > 99 ? "99+" : n.badge}</i> : null}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
          <div className="drail-foot">
            <NavLink className="drail-item" to="/new?from=desk">
              <span className="drail-ic"><Icon.pen /></span><span className="drail-l">Write Script</span><span className="drail-tip" aria-hidden>Write Script<small>Opens ScriptStudio</small></span>
            </NavLink>
            <button className="drail-item drail-toggle" onClick={() => setFull(!full)} aria-expanded={full} aria-label={full ? "Collapse the sidebar" : "Expand the sidebar to show names"}>
              <span className="drail-ic"><Icon.back /></span><span className="drail-l">Collapse</span><span className="drail-tip" aria-hidden>Expand sidebar</span>
            </button>
          </div>
        </aside>
      )}
      {side && (
        <header className="dtop">
          <form className="dtop-search" role="search" onSubmit={search}>
            <Icon.search />
            <input ref={searchRef} type="search" placeholder="Search briefs, clients, products" aria-label="Search everywhere" />
            <kbd aria-hidden>/</kbd>
          </form>
          <div className="dtop-tools">
            <ThemeButton />
            <span className="dtop-div" aria-hidden />
            {chip}
          </div>
        </header>
      )}
      <header className="dhead">
        <NavLink className="dhead-brand" to="/desk" aria-label="Brief Desk home"><Mark className="dhead-mark" /></NavLink>
        <div className="dhead-tools">
          <ThemeButton />
          {account}
          {newBrief && <NavLink to="/desk/briefs/new" className="btn primary dhead-new"><Icon.plus /> <span>New brief</span></NavLink>}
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
                <Route index element={<Orders />} />
                <Route path="my" element={<Orders preset="my" />} />
                <Route path="scripts" element={<Orders key="scripts" preset="scripts" />} />
                {can(me, "briefs") && <Route path="briefs/new" element={<NewBrief />} />}
                <Route path="p/:id" element={<ProjectPage />} />
                <Route path="reports" element={<Reports />} />
                {can(me, "clients") && <Route path="clients" element={<Clients />} />}
                {(can(me, "production") || can(me, "scripts")) && <Route path="production" element={<ProductionBoard />} />}
                {can(me, "people") && <Route path="people" element={<People />} />}
                {can(me, "people") && <Route path="activity" element={<ActivityPage />} />}
              </>)}
              <Route path="*" element={<Navigate to="/desk" replace />} />
            </Routes>
          </div>
        </ErrorBoundary>
      </main>
      {side && (
        <nav className="tabbar dtabbar" aria-label="Brief Desk navigation" ref={tabRef}>
          <span className="dtab-ind" style={tabInd} aria-hidden />
          {[flat[0], flat[1], ...flat.slice(2).filter((n) => n.to === "/desk/production" || n.to === "/desk/reports")].slice(0, 4).map((n) => <NavLink key={n.to} to={n.to} end={n.end}>{n.icon}<span>{n.short || n.label}</span></NavLink>)}
          {newBrief && <NavLink to="/desk/briefs/new" className="tab-new" aria-label="New brief"><Icon.plus /></NavLink>}
        </nav>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ sign-in

function AuthFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="desk-auth">
      <div className="desk-auth-card card">
        <div className="dauth-brand"><Mark className="dauth-mark" /><span className="sr-only">Brief Desk</span></div>
        {children}
      </div>
      <div className="desk-auth-side">
        <h1 className="display-sm">Client briefs to <mark className="hl">approved scripts</mark>, all in one place.</h1>
        <ol className="desk-flow">
          <li><b>Brief</b><span>The account manager collects what the creative needs, with a checklist for each type.</span></li>
          <li><b>Scripts</b><span>The creative team writes a few options for each video or design.</span></li>
          <li><b>Approval</b><span>The client compares the options and approves one, or asks for changes.</span></li>
          <li><b>Production</b><span>Approved scripts go straight to the production board, ready to assign.</span></li>
        </ol>
      </div>
    </div>
  );
}

type AuthState = { needs_setup: boolean; passcode_required: boolean };

function SignIn({ onIn }: { onIn: (t: string, u: Me) => void }) {
  const [mode, setMode] = useState<"login" | "admin">("login");
  const [state, setState] = useState<AuthState | null>(null);
  const [f, setF] = useState({ email: "", password: "", name: "", passcode: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // The free server can take a minute to wake up, so keep asking until it answers.
  useEffect(() => {
    let alive = true;
    (async () => {
      for (let i = 0; i < 6 && alive; i++) {
        try { const st = await desk.get<AuthState>("/auth/state"); if (alive) { setState(st); if (st.needs_setup) setMode("admin"); } return; }
        catch { await new Promise((r) => setTimeout(r, 5000)); }
      }
    })();
    return () => { alive = false; };
  }, []);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const r = mode === "login"
        ? await desk.post<{ token: string; user: Me }>("/auth/login", { email: f.email.trim(), password: f.password })
        : await desk.post<{ token: string; user: Me }>("/auth/setup", { ...f, email: f.email.trim(), passcode: f.passcode.trim() });
      onIn(r.token, r.user);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const first = !!state?.needs_setup;
  const noPasscode = state && !state.passcode_required;
  return (
    <AuthFrame>
      <div className="seg-mini auth-switch" role="tablist" aria-label="How do you want to sign in?">
        <button role="tab" aria-selected={mode === "login"} className={mode === "login" ? "on" : ""} onClick={() => { setMode("login"); setErr(""); }}>Team sign-in</button>
        <button role="tab" aria-selected={mode === "admin"} className={mode === "admin" ? "on" : ""} onClick={() => { setMode("admin"); setErr(""); }}>Admin passcode</button>
      </div>
      <h2 className="auth-title">{mode === "login" ? "Sign in to Brief Desk" : first ? "Set up your admin account" : "Admin access"}</h2>
      <p className="auth-sub">
        {mode === "login"
          ? "For the creative team and account managers. Clients don't need to sign in. They use the review link we send them."
          : first ? "No one has set up Brief Desk yet. Create the first admin account using the ScriptStudio admin passcode."
          : "Use the ScriptStudio admin passcode to create an admin account. If you already have one, this resets its password."}
      </p>
      {!state && <p className="auth-note" role="status"><Spinner /> Connecting to the server. On the free plan this can take up to a minute.</p>}
      <form onSubmit={go} noValidate>
        {mode === "admin" && <label className="field"><span className="label">Your name{!first && <em>only needed for a new account</em>}</span><input type="text" value={f.name} onChange={set("name")} autoComplete="name" /></label>}
        <label className="field"><span className="label">Work email</span><input type="text" inputMode="email" autoCapitalize="none" spellCheck={false} value={f.email} onChange={set("email")} required autoComplete="username" /></label>
        <label className="field"><span className="label">{mode === "admin" ? "Choose a password" : "Password"}{mode === "admin" && <em>at least 8 characters</em>}</span><input type="password" value={f.password} onChange={set("password")} required autoComplete={mode === "login" ? "current-password" : "new-password"} /></label>
        {mode === "admin" && !noPasscode && <label className="field"><span className="label">Admin passcode</span><input type="password" autoCapitalize="none" spellCheck={false} value={f.passcode} onChange={set("passcode")} required autoComplete="off" /><span className="hint">The ADMIN_PASSCODE value in your Render settings.</span></label>}
        {err && <p className="desk-err" role="alert">{err}</p>}
        <button className="btn primary block lg" style={{ marginTop: 22 }} disabled={busy || !f.email || !f.password || (mode === "admin" && !noPasscode && !f.passcode)}>
          {busy ? <Spinner /> : mode === "login" ? "Sign in" : first ? "Create admin account" : "Continue"}
        </button>
      </form>
      {mode === "login" && <p className="auth-foot">Forgot your password? Ask an admin for a reset link.</p>}
    </AuthFrame>
  );
}

function JoinLink({ onIn }: { onIn: (t: string, u: Me) => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [err, setErr] = useState("");
  useEffect(() => {
    const key = decodeURIComponent(window.location.hash.slice(1));
    if (!key) { setErr("Part of the link is missing. Copy the full link from the message and open it again."); return; }
    desk.post<{ token: string; user: Me }>("/auth/client-link", { key })
      .then((r) => { onIn(r.token, r.user); history.replaceState(null, "", window.location.pathname); toast(`Welcome, ${r.user.name.split(" ")[0]}`, "ok"); nav("/desk", { replace: true }); })
      .catch((e) => setErr((e as Error).message));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AuthFrame>
      {err ? <><h2 className="auth-title">This link didn't work</h2><p className="auth-sub">{err}</p></> : <><h2 className="auth-title">Opening your projects…</h2><p className="auth-sub">This can take up to a minute if the server is waking up.</p><PageSkeleton /></>}
    </AuthFrame>
  );
}

/** A team member opens their invite (or password-reset) link and chooses a password. */
function InviteAccept({ onIn }: { onIn: (t: string, u: Me) => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const [key] = useState(() => decodeURIComponent(window.location.hash.slice(1)));
  const [who, setWho] = useState<{ name: string; email: string } | null>(null);
  const [err, setErr] = useState("");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!key) { setErr("Part of the link is missing. Copy the full link and open it again."); return; }
    desk.post<{ name: string; email: string }>("/auth/invite/check", { key }).then(setWho).catch((e) => setErr((e as Error).message));
  }, [key]);
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const r = await desk.post<{ token: string; user: Me }>("/auth/invite", { key, password: pw });
      onIn(r.token, r.user); history.replaceState(null, "", window.location.pathname);
      toast(`Welcome, ${r.user.name.split(" ")[0]}`, "ok"); nav("/desk", { replace: true });
    } catch (x) { setErr((x as Error).message); setBusy(false); }
  };
  return (
    <AuthFrame>
      {!who && !err ? <><h2 className="auth-title">Checking your link…</h2><PageSkeleton /></> : !who ? <><h2 className="auth-title">This link didn't work</h2><p className="auth-sub">{err}</p></> : (
        <form onSubmit={go}>
          <h2 className="auth-title">Welcome, {who.name.split(" ")[0]}</h2>
          <p className="auth-sub">Choose a password for <b>{who.email}</b>. You'll use it to sign in to Brief Desk.</p>
          <label className="field"><span className="label">Password<em>at least 8 characters</em></span><input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus /></label>
          {err && <p className="auth-note err">{err}</p>}
          <button className="btn primary block lg" style={{ marginTop: 22 }} disabled={busy || pw.length < 8}>{busy ? <Spinner /> : "Set password and sign in"}</button>
        </form>
      )}
    </AuthFrame>
  );
}
