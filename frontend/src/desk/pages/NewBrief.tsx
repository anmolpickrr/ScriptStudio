import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Icon, Spinner, useToast } from "../../components/ui";
import { Client, desk, Project } from "../api";
import { API_BASE } from "../../api";
import { useDesk } from "../DeskApp";
import { ClientForm } from "./Clients";
import { DateInput } from "../components";

/** Step 1 of a brief: who, what and how many. The full brief opens straight after (one screen, autosaved). */
export default function NewBrief() {
  const { catalog } = useDesk();
  const nav = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const [clients, setClients] = useState<Client[] | null>(null);
  const [clientId, setClientId] = useState(params.get("client") || "");
  const [adding, setAdding] = useState(false);
  const [type, setType] = useState("ai_ugc");
  const [tier, setTier] = useState("");
  const [due, setDue] = useState("");
  const [link, setLink] = useState("");
  const [phase, setPhase] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { desk.get<Client[]>("/clients").then(setClients).catch((e) => toast(e.message, "error")); }, [toast]);
  const t = catalog.types.find((x) => x.id === type)!;
  useEffect(() => { setTier(t.tiers[0]?.id || ""); }, [type]); // eslint-disable-line react-hooks/exhaustive-deps

  // wake the server (free hosting sleeps when idle) while the form is being filled in
  useEffect(() => { fetch(API_BASE + "/api/health").catch(() => undefined); }, []);
  // start reading the product page as soon as a link is pasted, so the brief opens already filled in
  const [peeked, setPeeked] = useState("");
  useEffect(() => {
    const u = link.trim();
    if (!/^https?:\/\/[^\s/]+\.[^\s]+/.test(u) || u === peeked) return;
    const id = setTimeout(() => { setPeeked(u); desk.post("/peek", { url: u }).catch(() => undefined); }, 500);
    return () => clearTimeout(id);
  }, [link, peeked]);
  const create = async () => {
    if (!clientId) { toast("Choose a client first.", "error"); return; }
    setBusy(true);
    try {
      setPhase("Creating the brief…");
      const p = await desk.post<Project>("/projects", { client_id: clientId, creative_type: type, tier, due_date: due });
      if (link.trim()) {
        setPhase("Reading the product page…");
        // usually instant (the page was read while the form was filled in); never wait more than 12s
        await Promise.race([desk.post(`/projects/${p.id}/autofill`, { url: link.trim() }).catch(() => undefined),
          new Promise((r) => setTimeout(r, 12000))]);
      }
      nav(`/desk/p/${p.id}`, { replace: true });
    } catch (e) { toast((e as Error).message, "error"); setBusy(false); setPhase(""); }
  };
  return (
    <div className="narrow">
      <div className="page-head"><div className="grow"><div className="eyebrow">New brief</div><h1>New requirement</h1>
        <p>Pick the client, paste the product link and choose what to make. We fill in what we can, from the product page and this client's last brief, so you only answer what's new.</p></div></div>

      <section className="card">
        <h2><span className="stepnum">1</span>Client</h2>
        {!clients ? <Spinner /> : adding ? (
          <ClientForm onDone={(c) => { if (c) { setClients([...clients, c]); setClientId(c.id); } setAdding(false); }} />
        ) : (
          <div className="row" style={{ marginTop: 12 }}>
            <select value={clientId} onChange={(e) => setClientId(e.target.value)} style={{ flex: 1, minWidth: 220 }} aria-label="Client">
              <option value="">Choose a client…</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            <button className="btn" onClick={() => setAdding(true)}><Icon.plus /> Add client</button>
          </div>
        )}
      </section>

      <section className="card" style={{ marginTop: 10 }}>
        <h2><span className="stepnum">2</span>Product link <em className="muted small" style={{ fontWeight: 400 }}>fills the brief for you</em></h2>
        <input type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://brand.com/products/…" style={{ marginTop: 10 }} aria-label="Product link" />
        <p className="hint">{peeked && peeked === link.trim() ? "Reading the page now. Carry on, it'll be ready when you start." : "We read the product name, price and selling points from the page. You can check and change everything."}</p>
      </section>

      <section className="card" style={{ marginTop: 10 }}>
        <h2><span className="stepnum">3</span>Creative type</h2>
        <div className="typegrid">
          {catalog.types.map((x) => (
            <button key={x.id} className={`typecard ${type === x.id ? "on" : ""}`} onClick={() => setType(x.id)} aria-pressed={type === x.id}>
              <span className="tc-ic">{x.kind === "video" ? <Icon.film /> : <Icon.frame />}</span>
              <b>{x.label}</b><small>{x.desc}</small>
            </button>
          ))}
        </div>
        {t.tiers.length > 0 && (<>
          <h3 className="sub-h">Package</h3>
          <div className="tiergrid">
            {t.tiers.map((x) => (
              <button key={x.id} className={`tiercard ${tier === x.id ? "on" : ""}`} onClick={() => setTier(x.id)} aria-pressed={tier === x.id}>
                <b>{x.label}</b>
                <small>{[x.max_sec ? `up to ${x.max_sec}s` : x.id === "custom" ? "you set the length" : "", x.script_approval === false ? "no script sign-off" : x.script_approval ? "script sign-off" : "", x.hooks ? `${x.hooks} extra hooks` : "", x.revisions && `${x.revisions} revision${x.revisions > 1 ? "s" : ""}`, x.tat].filter(Boolean).join(" · ")}</small>
              </button>
            ))}
          </div>
        </>)}
      </section>

      <section className="card" style={{ marginTop: 14 }}>
        <h2><span className="stepnum">4</span>Delivery date <em className="muted small" style={{ fontWeight: 400 }}>optional</em></h2>
        <DateInput value={due} onChange={(v) => setDue(v)} style={{ marginTop: 12, maxWidth: 260 }} aria-label="Delivery date" />
      </section>
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 18 }}>
        <button className="btn primary lg" onClick={create} disabled={busy || !clientId}>{busy ? <><Spinner /> {phase}</> : <>Start the brief <Icon.arrow /></>}</button>
      </div>
    </div>
  );
}
