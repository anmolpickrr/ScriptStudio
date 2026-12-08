import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Icon, Spinner, useToast } from "../../components/ui";
import { Client, desk, Project } from "../api";
import { useDesk } from "../DeskApp";
import { ClientForm } from "./Clients";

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
  const [qty, setQty] = useState(10);
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { desk.get<Client[]>("/clients").then(setClients).catch((e) => toast(e.message, "error")); }, [toast]);
  const t = catalog.types.find((x) => x.id === type)!;
  useEffect(() => { setTier(t.tiers[0]?.id || ""); }, [type]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async () => {
    if (!clientId) { toast("Choose a client first.", "error"); return; }
    setBusy(true);
    try {
      const tr = t.tiers.find((x) => x.id === tier);
      const p = await desk.post<Project>("/projects", { client_id: clientId, creative_type: type, tier, quantity: qty, due_date: due,
        brief: tr?.max_sec ? { duration_sec: tr.max_sec } : {} });
      nav(`/desk/p/${p.id}`, { replace: true });
    } catch (e) { toast((e as Error).message, "error"); setBusy(false); }
  };
  return (
    <div className="narrow">
      <div className="page-head"><div className="grow"><div className="eyebrow">New brief</div><h1>What has the client ordered?</h1>
        <p>Choose the client, the creative type and how many they need. Next, you'll fill in the brief, which lists exactly what to collect for that type.</p></div></div>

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

      <section className="card" style={{ marginTop: 14 }}>
        <h2><span className="stepnum">2</span>Creative type</h2>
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
                <small>{[x.max_sec && `up to ${x.max_sec}s`, x.script_approval === false ? "no script sign-off" : x.script_approval ? "script sign-off" : "", x.hooks ? `${x.hooks} extra hooks` : "", x.revisions && `${x.revisions} revision${x.revisions > 1 ? "s" : ""}`, x.tat].filter(Boolean).join(" · ")}</small>
              </button>
            ))}
          </div>
        </>)}
      </section>

      <section className="card" style={{ marginTop: 14 }}>
        <h2><span className="stepnum">3</span>Quantity and delivery date</h2>
        <div className="grid2">
          <label className="field"><span className="label">Number of {t.unit}s<span className="req">*</span></span><input type="number" min={1} max={100} value={qty} onChange={(e) => setQty(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} /><p className="hint">Each one gets its own script options and its own approval.</p></label>
          <label className="field"><span className="label">Delivery date <em>optional</em></span><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></label>
        </div>
      </section>
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 18 }}>
        <button className="btn primary lg" onClick={create} disabled={busy || !clientId}>{busy ? <Spinner /> : <>Continue to brief <Icon.arrow /></>}</button>
      </div>
    </div>
  );
}
