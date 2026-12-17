import { CSSProperties, KeyboardEvent as RKeyboardEvent, ReactNode, RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Dictate, hasFormatting, PaletteInput, PaletteView, RichText } from "./rich";
import { Icon, Modal, Spinner, timeAgo, useToast } from "../components/ui";
import {
  Catalog, Comment, CType, desk, Field, fmtDate, isEmpty, missingOf, Option, OPTION_LABEL, Project, Scene, Slot, slotStage,
  Summary, visibleField, optionsFor, fixDependents,
} from "./api";

/** A sliding highlight: measures the element matching `sel` inside `box` and returns the style that moves an
 *  absolutely placed indicator onto it. Re-measures when deps change and when the box resizes. */
export function useIndicator(box: RefObject<HTMLElement | null>, sel: string, deps: unknown[]): CSSProperties {
  const [st, setSt] = useState<CSSProperties>({ opacity: 0 });
  const first = useRef(true);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const place = () => {
      const t = el.querySelector<HTMLElement>(sel);
      if (!t) { setSt((s) => ({ ...s, opacity: 0 })); return; }
      const b = el.getBoundingClientRect(), r = t.getBoundingClientRect();
      setSt({ opacity: 1, width: r.width, height: r.height, transform: `translate(${r.left - b.left + el.scrollLeft}px, ${r.top - b.top + el.scrollTop}px)`,
        transition: first.current ? "none" : undefined });
      first.current = false;
    };
    place();
    const ro = new ResizeObserver(place); ro.observe(el);
    return () => ro.disconnect();
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return st;
}

/** Counts up to n on first show and eases between later values. Honours reduced motion. */
export function useCountUp(n: number, ms = 650): number {
  const [v, setV] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setV(n); from.current = n; return; }
    const a = from.current, t0 = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - p, 3);
      setV(Math.round(a + (n - a) * e));
      if (p < 1) raf = requestAnimationFrame(tick); else from.current = n;
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = n; };
  }, [n, ms]);
  return v;
}

export const typeOf = (cat: Catalog, id: string) => cat.types.find((t) => t.id === id)!;

/** Round initials, coloured from the name so the same client or person always gets the same colour. */
const AV_COLORS = ["#6037d7", "#e8590c", "#0e9f8e", "#2f6fd6", "#c2850c", "#b8408f", "#5b6478", "#8f6cf0", "#d9485f", "#3f8f4f"];
export function Avatar({ name, small, person }: { name: string; small?: boolean; person?: boolean }) {
  const words = (name || "?").trim().split(/\s+/);
  const ini = (words[0][0] + (words.length > 1 ? words[words.length - 1][0] : words[0][1] || "")).toUpperCase();
  let h = 0; for (const ch of name || "") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return <span className={`dav ${small ? "sm" : ""} ${person ? "round" : ""}`} style={{ "--av": AV_COLORS[h % AV_COLORS.length] } as React.CSSProperties} aria-hidden>{ini}</span>;
}

export function Pill({ k, children }: { k: string; children: ReactNode }) {
  return <span className={`dpill s-${k}`}><i />{children}</span>;
}

/** What the client sees: no internal production steps. */
export function ClientSlotPill({ s }: { s: Slot }) {
  const pr = s.production?.status;
  const [k, l] = s.status === "client_review" ? ["client_review", "Ready for your review"]
    : s.status === "changes_requested" ? ["changes_requested", "Being revised"]
    : s.status === "scripting" ? ["scripting", "In progress"]
    : pr === "delivered" ? ["p_delivered", "Delivered"] : pr && pr !== "ready" ? ["p_in", "In production"] : ["p_ready", "Approved"];
  return <Pill k={k}>{l}</Pill>;
}

export function SlotPill({ s }: { s: Slot }) {
  const st = slotStage(s);
  return <Pill k={st.key}>{st.label}</Pill>;
}

/** Stacked bar of where each deliverable is. */
export function StageBar({ s }: { s: Summary }) {
  const parts: [string, number, string][] = [
    ["scripting", s.scripting, "Scripting"], ["client_review", s.client_review, "Pending approval"],
    ["changes_requested", s.changes_requested, "Revisions required"],
    ["p_in", s.in_production, "In production"], ["p_delivered", s.delivered, "Delivered"],
  ];
  const ready = s.approved - s.in_production - s.delivered;
  if (ready > 0) parts.splice(3, 0, ["p_ready", ready, "Ready for production"]);
  return (
    <div className="stagebar" title={parts.filter((p) => p[1]).map((p) => `${p[1]} ${p[2]}`).join(" · ")}>
      {s.total ? parts.filter((p) => p[1]).map(([k, n]) => <i key={k} className={`s-${k}`} style={{ flex: n }} />) : <i className="s-none" style={{ flex: 1 }} />}
    </div>
  );
}

export function Stat({ n, label, k, onClick, active }: { n: number; label: string; k: string; onClick?: () => void; active?: boolean }) {
  return (
    <button className={`dstat s-${k} ${active ? "on" : ""}`} onClick={onClick} disabled={!onClick}>
      <b>{n}</b><span>{label}</span>
    </button>
  );
}

export function Empty({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) {
  return <div className="card empty slim"><div className="art">{icon || <Icon.doc />}</div><h2>{title}</h2>{children}</div>;
}

// ------------------------------------------------------------------ brief form (dynamic by creative type)

function UrlList({ value, onChange, placeholder }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const rows = value.length ? value : [""];
  return (
    <div className="urllist">
      {rows.map((v, i) => (
        <div className="row" key={i} style={{ flexWrap: "nowrap" }}>
          <input type="url" autoComplete="off" value={v} placeholder={placeholder || "https://"} className={v && !/^https?:\/\/\S+\.\S+/.test(v) ? "invalid" : ""}
                 onChange={(e) => { const n = [...rows]; n[i] = e.target.value; onChange(n); }} />
          {rows.length > 1 && <button type="button" className="btn ghost icon sm" aria-label="Remove link" onClick={() => onChange(rows.filter((_, j) => j !== i))}><Icon.trash /></button>}
        </div>
      ))}
      <button type="button" className="btn ghost sm" onClick={() => onChange([...rows, ""])}><Icon.plus /> Add a link</button>
    </div>
  );
}

export function FieldInput({ f, value, onChange }: { f: Field; value: unknown; onChange: (v: unknown) => void }) {
  const id = `f-${f.key}`;
  switch (f.type) {
    case "palette": return <PaletteInput id={id} value={value} onChange={onChange} />;
    case "textarea": return <textarea id={id} className="short" style={{ height: Math.min(360, Math.max(0, String(value || "").split("\n").length - 3) * 22 + 96) }} value={(value as string) || ""} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} />;
    case "url": {
      const v = (value as string) || "";
      return <input id={id} type="url" autoComplete="off" value={v} placeholder={f.placeholder || "https://drive.google.com/…"} className={v && !/^https?:\/\/\S+\.\S+/.test(v) ? "invalid" : ""} onChange={(e) => onChange(e.target.value)} />;
    }
    case "urls": return <UrlList value={(value as string[]) || []} onChange={onChange} placeholder={f.placeholder} />;
    case "number": return <input id={id} type="number" min={f.min} max={f.max} value={value === undefined || value === null ? "" : String(value)} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />;
    case "date": return <DateInput id={id} value={(value as string) || ""} onChange={(v) => onChange(v)} />;
    case "select": {
      const cur = Array.isArray(value) ? String(value[0] ?? "") : (value as string) || "";
      if (!f.options!.length) return <p className="hint" style={{ margin: "4px 0 0" }}>Choose the {f.depends_on === "platforms" ? "platform" : "option above"} first.</p>;
      if (f.options!.length <= 6) return (   // a few choices: one tap instead of a dropdown
        <div className="dchoice" role="radiogroup" aria-labelledby={`l-${f.key}`}>
          {f.options!.map((o) => <button type="button" key={o} role="radio" aria-checked={cur === o} className={cur === o ? "on" : ""} onClick={() => onChange(o)}>{o}</button>)}
        </div>
      );
      return (
      <select id={id} value={cur} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose…</option>
        {f.options!.map((o) => <option key={o}>{o}</option>)}
      </select>
    ); }
    case "toggle": return (
      <div className="dchoice" role="radiogroup" aria-labelledby={`l-${f.key}`}>
        {[["Yes", true], ["No", false]].map(([l, v]) => <button type="button" key={String(l)} role="radio" aria-checked={value === v} className={value === v ? "on" : ""} onClick={() => onChange(v)}>{l as string}</button>)}
      </div>
    );
    case "multi": case "checklist": {
      const arr = (value as string[]) || [];
      return (
        <div className={`optgrid ${f.type}`}>
          {f.options!.map((o) => (
            <label key={o} className={`dopt ${arr.includes(o) ? "on" : ""}`}>
              <input type="checkbox" checked={arr.includes(o)} onChange={() => onChange(arr.includes(o) ? arr.filter((x) => x !== o) : [...arr, o])} />{o}
            </label>
          ))}
        </div>
      );
    }
    default: return <input id={id} type="text" autoComplete="off" value={(value as string) || ""} placeholder={f.placeholder} onChange={(e) => onChange(e.target.value)} />;
  }
}

/** Record a short voice note in the browser, or attach an audio file. Stored on the server; the brief keeps its id. */
export function VoiceNote({ value, onChange, label }: { value?: string; onChange: (id: string) => void; label: string }) {
  const toast = useToast();
  const [rec, setRec] = useState<MediaRecorder | null>(null);
  const [secs, setSecs] = useState(0);
  const [busy, setBusy] = useState(false);
  const [src, setSrc] = useState("");
  const file = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setSrc("");
    if (value) desk.get<{ data: string }>(`/media/${value}`).then((m) => setSrc(m.data)).catch(() => setSrc(""));
  }, [value]);
  useEffect(() => { if (!rec) return; const t = setInterval(() => setSecs((x) => x + 1), 1000); return () => clearInterval(t); }, [rec]);
  const upload = async (blob: Blob) => {
    if (blob.size > 2_800_000) { toast("That recording is too long. Keep it under about 3 minutes.", "error"); return; }
    setBusy(true);
    try {
      const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(blob); });
      const m = await desk.post<{ id: string }>("/media", { data: data.replace(/^data:[^;,]*/, (h) => h.startsWith("data:audio/") ? h : "data:audio/webm") });
      onChange(m.id); toast("Voice note saved", "ok");
    } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  const start = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const r = new MediaRecorder(stream);
      const parts: Blob[] = [];
      r.ondataavailable = (e) => parts.push(e.data);
      r.onstop = () => { stream.getTracks().forEach((x) => x.stop()); setRec(null); upload(new Blob(parts, { type: r.mimeType || "audio/webm" })); };
      r.start(); setSecs(0); setRec(r);
      setTimeout(() => r.state === "recording" && r.stop(), 180_000);
    } catch { toast("We couldn't use your microphone. Allow microphone access, or attach an audio file instead.", "error"); }
  };
  return (
    <div className="voicenote">
      {rec ? <button type="button" className="btn sm danger rec" onClick={() => rec.stop()}><i className="recdot" /> Stop · {Math.floor(secs / 60)}:{String(secs % 60).padStart(2, "0")}</button>
        : <button type="button" className="btn sm" onClick={start} disabled={busy} aria-label={`Record ${label}`}><Icon.mic /> {value ? "Record again" : "Record"}</button>}
      {!rec && <button type="button" className="btn sm ghost" onClick={() => file.current?.click()} disabled={busy}><Icon.upload /> Attach audio</button>}
      <input ref={file} type="file" accept="audio/*" hidden onChange={(e) => { const x = e.target.files?.[0]; if (x) upload(x); e.target.value = ""; }} />
      {busy && <Spinner />}
      {value && src && <audio controls src={src} preload="none" />}
      {value && !rec && <button type="button" className="btn sm ghost icon" aria-label="Remove voice note" onClick={() => onChange("")}><Icon.trash /></button>}
    </div>
  );
}

/** Values that follow from the type, package and model, shown so people can see them without typing them. */
function AutoSpecs({ t, brief }: { t: CType; brief: Record<string, unknown> }) {
  const items: [string, string][] = [];
  if (brief.duration_sec && !t.fields.some((f) => f.key === "duration_sec" && visibleField(f, brief))) items.push(["Duration", `up to ${brief.duration_sec}s, set by the package`]);
  if (brief.file_format && !t.fields.some((f) => f.key === "file_format")) items.push(["File", `${brief.file_format}, standard for ${t.short}`]);
  if (!items.length) return null;
  return <div className="autospecs wide">{items.map(([k, v]) => <span key={k} className="chip-meta"><Icon.check /> <b>{k}:</b> {v}</span>)}</div>;
}

const BRIEF_STEPS = [
  { id: "product", title: "Product", desc: "What we're advertising and what the ad should say.", sections: ["basics", "messaging"] },
  { id: "format", title: "Look & format", desc: "Where it runs, its size and how it should look.", sections: ["format", "visual"] },
  { id: "story", title: "Story", desc: "Who's on screen, the voice, and your idea. Talk or type.", sections: ["creative"] },
  { id: "brand", title: "Brand & sign-off", desc: "Brand files, rules and who approves.", sections: ["assets", "approvals"] },
];
// worth asking even though optional
const ALWAYS = new Set(["script_direction", "creative_style", "offer", "brand_colors"]);

/** Paste a product link; we read the page and fill the product details. */
function LinkFill({ brief, onChange, onAutofill }: { brief: Record<string, unknown>; onChange: (b: Record<string, unknown>) => void;
  onAutofill: (url: string) => Promise<{ images?: string[]; filled?: string[]; note?: string } | void> }) {
  const links = (brief.product_links as string[] | undefined) || [];
  const [url, setUrl] = useState(links[0] || "");
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<{ images?: string[]; filled?: string[]; note?: string } | null>(null);
  const fill = async () => {
    const u = url.trim();
    if (!u) return;
    setBusy(true);
    try { setRes((await onAutofill(u)) || null); } finally { setBusy(false); }
  };
  return (
    <div className="linkfill" id="w-product_links">
      <label className="label" htmlFor="f-product_links">Product link<span className="req" aria-label="required">*</span><span className="hint-inline">We'll read the page and fill in the details</span></label>
      <div className="linkfill-row">
        <input id="f-product_links" type="url" inputMode="url" placeholder="https://brand.com/products/…" value={url}
          onChange={(e) => { setUrl(e.target.value); onChange({ ...brief, product_links: [e.target.value, ...links.slice(1)].filter(Boolean) }); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); fill(); } }} />
        <button type="button" className="btn primary" onClick={fill} disabled={busy || !url.trim()}>{busy ? <><Spinner /> Reading page…</> : <><Icon.spark /> Fill from page</>}</button>
      </div>
      {res && <div className="linkfill-res">
        {res.images && res.images.length > 0 && <div className="linkfill-imgs">{res.images.slice(0, 4).map((src) => <img key={src} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />)}</div>}
        <span className="small">{res.filled?.length ? `Filled ${res.filled.length} field${res.filled.length > 1 ? "s" : ""} from the page. Check them below.` : res.note || "Nothing new to fill: those fields already have answers."}</span>
      </div>}
    </div>
  );
}

/** The brief as four short steps (Product › Look & format › Story › Brand & sign-off), then a review.
 * Answers filled for the user (from the product page or the client's last brief) fold into one line per step;
 * optional extras sit behind "Add more detail", so each step shows only what still needs a person. */
export function BriefForm({ cat: _cat, t, tier = "", brief, onChange: setBrief, saving, footer, prefill = {}, onAutofill, review }: {
  cat: Catalog; t: CType; tier?: string; brief: Record<string, unknown>; onChange: (b: Record<string, unknown>) => void; saving?: string; footer?: ReactNode;
  prefill?: Record<string, string>; onAutofill?: (url: string) => Promise<{ images?: string[]; filled?: string[]; note?: string } | void>; review?: ReactNode;
}) {
  const onChange = (b: Record<string, unknown>) => setBrief(fixDependents(t, tier, b));
  const toast = useToast();
  const missing = missingOf(t, brief);
  const assets = t.fields.filter((f) => f.asset);
  const copyChecklist = () => {
    const lines = [`Hi! To get started on your ${t.label.toLowerCase()} creatives, could you please share:`, ""];
    missing.forEach((f) => lines.push(`• ${f.label}${f.placeholder ? ` (e.g. ${f.placeholder})` : ""}`));
    const optional = t.fields.filter((f) => !f.required && f.asset && visibleField(f, brief) && isEmpty(brief[f.key]));
    if (optional.length) { lines.push("", "If you have them, these help too:"); optional.forEach((f) => lines.push(`• ${f.label}`)); }
    lines.push("", "A Google Drive link works best for images and videos. Thanks!");
    navigator.clipboard?.writeText(lines.join("\n")).then(() => toast("Message copied. Paste it into WhatsApp or email.", "ok"), () => toast("Your browser blocked copying. Please try again.", "error"));
  };
  const [step, setStep] = useState(0);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const top = useRef<HTMLDivElement>(null);
  const steps = BRIEF_STEPS.map((st) => {
    const fields = t.fields.filter((f) => st.sections.includes(f.section) && visibleField(f, brief) && !(onAutofill && f.key === "product_links"));
    const filled = fields.filter((f) => prefill[f.key] && !isEmpty(brief[f.key]) && !missing.includes(f));
    const extra = fields.filter((f) => !f.required && !ALWAYS.has(f.key) && isEmpty(brief[f.key]) && !filled.includes(f));
    const ask = fields.filter((f) => !filled.includes(f) && !extra.includes(f));
    return { ...st, fields, filled, extra, ask, todo: fields.filter((f) => missing.includes(f)).length };
  }).filter((st) => st.fields.length);
  const last = steps.length;  // the review comes after the last step
  const go = (i: number) => { setStep(Math.max(0, Math.min(i, last))); top.current?.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const cur = steps[Math.min(step, last - 1)];
  // the step panel fills the rest of the screen (the page itself doesn't scroll); only a very short
  // window scrolls inside the panel, with Back / Next always visible
  const fitEl = useRef<HTMLElement | null>(null);
  const fit = (el: HTMLElement | null) => { fitEl.current = el; size(); requestAnimationFrame(size); setTimeout(size, 250); };
  const size = () => {
    const el = fitEl.current; if (!el) return;
    if (window.innerWidth <= 960) { el.style.maxHeight = ""; return; }
    const r = el.getBoundingClientRect();
    const below = document.documentElement.scrollHeight - (r.bottom + window.scrollY);  // page padding under the panel
    el.style.maxHeight = `${Math.max(320, window.innerHeight - (r.top + window.scrollY) - below)}px`;
  };
  useEffect(() => { window.addEventListener("resize", size); return () => window.removeEventListener("resize", size); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const field = (f: Field) => {
    const miss = f.required && missing.includes(f);
    return (
      <div key={f.key} id={`w-${f.key}`} className={`field ${["textarea", "urls", "multi", "checklist", "palette"].includes(f.type) ? "wide" : (f.options || []).join("").length > 44 ? "span2" : ""}`}>
        <label className="label" htmlFor={`f-${f.key}`} id={`l-${f.key}`}>
          {f.label}{f.required ? <span className="req" aria-label="required">*</span> : <em>optional</em>}
          {f.asset && <span className="asset-tag">From client</span>}
          {prefill[f.key] && <span className="src-tag" title="Filled for you. Change it if it's wrong.">{prefill[f.key] === "product page" ? "From product page" : "From last brief"}</span>}
          {miss && <span className="miss-dot" title="Required" />}
        </label>
        {f.type === "textarea" && f.audio ? <div className="mic-field">
          <FieldInput f={f} value={brief[f.key]} onChange={(v) => onChange({ ...brief, [f.key]: v })} />
          <Dictate value={String(brief[f.key] || "")} onChange={(v) => onChange({ ...brief, [f.key]: v })} />
        </div>
        : <FieldInput f={f.type === "select" && (f.option_map || f.tier_options) ? { ...f, options: optionsFor(f, tier, brief) } : f} value={brief[f.key]} onChange={(v) => onChange({ ...brief, [f.key]: v })} />}
        {f.type === "textarea" && hasFormatting(String(brief[f.key] || "")) && <div className="rpreview"><span className="small muted">Preview</span><RichText text={String(brief[f.key])} /></div>}
        {f.audio && (f.type !== "textarea" || !!brief[`${f.key}_audio`]) && <VoiceNote label={f.label} value={brief[`${f.key}_audio`] as string | undefined} onChange={(id) => onChange({ ...brief, [`${f.key}_audio`]: id })} />}
        {f.help && <p className="hint">{f.help}</p>}
      </div>
    );
  };
  return (
    <div className="brief-layout">
      <div className="brief-main" ref={top}>
        <nav className="bsteps" aria-label="Brief steps">
          {steps.map((st, i) => (
            <button key={st.id} type="button" className={`${i === step ? "on" : ""} ${st.todo ? "" : "ok"}`} aria-current={i === step ? "step" : undefined} onClick={() => go(i)}>
              <i aria-hidden>{st.todo ? i + 1 : <Icon.check />}</i><span><b>{st.title}</b><small>{st.todo ? `${st.todo} to answer` : st.filled.length ? `${st.filled.length} filled for you` : "Done"}</small></span>
            </button>))}
          <button type="button" className={step === last ? "on" : ""} aria-current={step === last ? "step" : undefined} onClick={() => go(last)}>
            <i aria-hidden><Icon.doc /></i><span><b>Review</b><small>{missing.length ? `${missing.length} left` : "Ready"}</small></span>
          </button>
        </nav>

        {step < last ? (
          <section className="card brief-sec bstep fit" key={cur.id} ref={fit}>
            <div className="bstep-head"><h2>{cur.title}</h2><p className="hint">{cur.desc}</p></div>
            {cur.id === "product" && onAutofill && <LinkFill brief={brief} onChange={onChange} onAutofill={onAutofill} />}
            {cur.filled.length > 0 && (
              <div className={`bfilled ${open[cur.id] ? "open" : ""}`}>
                <button type="button" className="bfilled-row" onClick={() => setOpen({ ...open, [cur.id]: !open[cur.id] })} aria-expanded={!!open[cur.id]}>
                  <span className="bfilled-ic"><Icon.check /></span>
                  <span className="grow"><b>{cur.filled.length} filled for you</b><small>{cur.filled.map((f) => f.label).join(" · ")}</small></span>
                  <span className="linkbtn">{open[cur.id] ? "Hide" : "Review"}</span>
                </button>
                {open[cur.id] && <div className="brief-grid">{cur.filled.map(field)}</div>}
              </div>
            )}
            <div className="brief-grid">
              {cur.id === "format" && <AutoSpecs t={t} brief={brief} />}
              {cur.ask.map(field)}
            </div>
            {cur.ask.length === 0 && !cur.filled.length && <p className="muted small">Nothing to answer here.</p>}
            {cur.extra.length > 0 && (
              <details className="bmore" open={!!open[`x-${cur.id}`]} onToggle={(e) => setOpen({ ...open, [`x-${cur.id}`]: (e.target as HTMLDetailsElement).open })}>
                <summary>Add more detail <small>{cur.extra.map((f) => f.label.toLowerCase()).join(", ")}</small></summary>
                <div className="brief-grid">{cur.extra.map(field)}</div>
              </details>
            )}
            <div className="bstep-nav">
              {step > 0 ? <button type="button" className="btn ghost" onClick={() => go(step - 1)}><Icon.back /> {steps[step - 1].title}</button> : <span />}
              <span className="small muted">{saving}</span>
              <button type="button" className="btn primary" onClick={() => go(step + 1)}>{step + 1 < last ? <>Next: {steps[step + 1].title}</> : "Review brief"} <Icon.arrow /></button>
            </div>
          </section>
        ) : (
          <section className="card brief-sec bstep fit review" ref={fit}>
            <div className="bstep-head"><h2>Review and submit</h2><p className="hint">Everything in one place. Click a step above to change anything.</p></div>
            {missing.length > 0 && <div className="bmissing"><b>Still needed</b>{missing.map((f) => {
              // the product link lives in the "Fill from page" box on the Product step, not in its field list
              const i = Math.max(0, f.key === "product_links" ? steps.findIndex((st) => st.id === "product") : steps.findIndex((st) => st.fields.includes(f)));
              return <button key={f.key} type="button" className="chip-meta warn" onClick={() => { go(i); setTimeout(() => document.getElementById(`w-${f.key}`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 350); }}>{f.label}</button>;
            })}</div>}
            {assets.length > 0 && <details className="bmore">
              <summary>Get from the client <small>{assets.filter((f) => isEmpty(brief[f.key])).length} still to collect</small></summary>
              <ul className="assetlist">
                {assets.map((f) => { const has = !isEmpty(brief[f.key]); return <li key={f.key} className={has ? "done" : ""}><span>{has ? <Icon.check /> : <i />}</span>{f.label}{f.required && !has && <span className="req">*</span>}</li>; })}
              </ul>
              <button type="button" className="btn sm" onClick={copyChecklist} style={{ marginTop: 10 }}><Icon.copy /> Copy request for client</button>
            </details>}
            {review}
            {footer}
          </section>
        )}
      </div>
    </div>
  );
}

function show(v: unknown, f?: Field): ReactNode {
  if (f?.type === "palette") return <PaletteView value={v} />;
  if (f?.type === "textarea" && typeof v === "string" && hasFormatting(v)) return <RichText text={v} />;
  if (v === true) return "Yes";
  if (v === false) return "No";
  if (Array.isArray(v)) return v.every((x) => /^https?:/.test(String(x)))
    ? <span className="linklist">{v.map((x) => <a key={String(x)} href={String(x)} target="_blank" rel="noreferrer noopener">{shortUrl(String(x))} <Icon.ext /></a>)}</span>
    : v.join(" · ");
  const s = String(v);
  if (/^https?:\/\/\S+$/.test(s)) return <a href={s} target="_blank" rel="noreferrer noopener">{shortUrl(s)} <Icon.ext /></a>;
  return <span style={{ whiteSpace: "pre-wrap" }}>{s}</span>;
}
export function shortUrl(u: string) { try { const x = new URL(u); return (x.hostname.replace(/^www\./, "") + x.pathname).slice(0, 48); } catch { return u.slice(0, 48); } }

/** Read-only brief, grouped, skipping empty answers. */
export function BriefView({ cat, p, compact }: { cat: Catalog; p: Project; compact?: boolean }) {
  const t = typeOf(cat, p.creative_type);
  const tier = t.tiers.find((x) => x.id === p.tier);
  return (
    <div className={`briefview ${compact ? "compact" : ""}`}>
      <div className="bv-head">
        <span className="chip-meta">{t.label}</span>{tier && <span className="chip-meta">{tier.label}{tier.max_sec ? ` · up to ${tier.max_sec}s` : p.brief.duration_sec ? ` · ${String(p.brief.duration_sec)}s` : ""}</span>}
        <span className="chip-meta">{p.quantity} × {t.unit}</span>{p.due_date && <span className="chip-meta"><Icon.clock /> Due {fmtDate(p.due_date)}</span>}
      </div>
      {cat.sections.map((sec) => {
        const rows = t.fields.filter((f) => f.section === sec.id && visibleField(f, p.brief) && (!isEmpty(p.brief[f.key]) || !!p.brief[`${f.key}_audio`]));
        if (!rows.length) return null;
        return (
          <details key={sec.id} className="bv-sec" open>
            <summary><h4>{sec.title}</h4><small>{rows.length}</small></summary>
            <dl className="bv-grid">{rows.map((f) => <div key={f.key}><dt>{f.label}</dt><dd>{!isEmpty(p.brief[f.key]) && show(p.brief[f.key], f)}{p.brief[`${f.key}_audio`] ? <PlayNote id={String(p.brief[`${f.key}_audio`])} /> : null}</dd></div>)}</dl>
          </details>
        );
      })}
    </div>
  );
}

function PlayNote({ id }: { id: string }) {
  const [src, setSrc] = useState("");
  return src ? <audio controls autoPlay src={src} className="playnote" />
    : <button type="button" className="btn sm ghost playnote" onClick={() => desk.get<{ data: string }>(`/media/${id}`).then((m) => setSrc(m.data)).catch(() => {})}><Icon.mic /> Play voice note</button>;
}

// ------------------------------------------------------------------ script option: display & editor

export function OptionDoc({ o, sceneLabel, showInternal }: { o: Option; sceneLabel: string; showInternal?: boolean }) {
  return (
    <div className="optdoc">
      {o.title && <h3 className="od-title">{o.title}</h3>}
      <div className="od-meta">{o.duration_sec ? <span><Icon.clock /> {o.duration_sec} sec</span> : null}<span>Version {o.version}</span></div>
      {o.hook && <div className="od-hook"><small>Hook</small><p>“{o.hook}”</p></div>}
      {o.alt_hooks?.filter(Boolean).length > 0 && <div className="od-block"><small>Alternative hooks</small><ol>{o.alt_hooks.filter(Boolean).map((h, i) => <li key={i}>“{h}”</li>)}</ol></div>}
      {o.concept && <div className="od-block"><small>Concept</small><p>{o.concept}</p></div>}
      {o.visual_direction && <div className="od-block"><small>Visual direction</small><p>{o.visual_direction}</p></div>}
      {o.scenes.length > 0 && (
        <div className="od-scenes">
          {o.scenes.map((s, i) => (
            <div className="od-scene" key={i}>
              <div className="od-sn">{sceneLabel} {i + 1}{s.label && <b> · {s.label}</b>}</div>
              {s.visual && <p><small>Visual</small>{s.visual}</p>}
              {s.vo && <p className="vo"><small>Voiceover / dialogue</small>“{s.vo}”</p>}
              {s.on_screen && <p><small>On-screen text</small>{s.on_screen}</p>}
            </div>
          ))}
        </div>
      )}
      {o.on_screen_text && <div className="od-block"><small>On-screen text throughout</small><p>{o.on_screen_text}</p></div>}
      {o.cta && <div className="od-block"><small>CTA</small><p><b>{o.cta}</b></p></div>}
      {showInternal && o.notes_internal && <div className="od-block internal"><small>Team notes (not shown to the client)</small><p>{o.notes_internal}</p></div>}
    </div>
  );
}

export function OptionStatusPill({ o }: { o: Option }) {
  return <Pill k={`o_${o.status}`}>{OPTION_LABEL[o.status]}</Pill>;
}

const EMPTY_SCENE: Scene = { label: "", visual: "", vo: "", on_screen: "" };
export type OptionDraft = Pick<Option, "title" | "hook" | "alt_hooks" | "concept" | "visual_direction" | "scenes" | "on_screen_text" | "cta" | "duration_sec" | "notes_internal">;

export function OptionEditor({ initial, t, p, onSave, onClose }: {
  initial?: Option; t: CType; p: Project; onSave: (o: OptionDraft) => Promise<void>; onClose: () => void;
}) {
  const defaultScenes = t.kind === "video" ? ["Hook", "Relatable moment", "Problem realisation", "Product and CTA"] : t.id === "carousel" ? Array.from({ length: Number(p.brief.slides) || 5 }, (_, i) => `Slide ${i + 1}`) : ["Main frame"];
  const [o, setO] = useState<OptionDraft>(() => initial ? { ...initial, alt_hooks: initial.alt_hooks || [], notes_internal: initial.notes_internal || "" } : {
    title: "", hook: "", alt_hooks: [], concept: "", visual_direction: "", on_screen_text: String(p.brief.mandatory_text || ""),
    cta: String(p.brief.cta || ""), duration_sec: (p.brief.duration_sec as number) || null, notes_internal: "",
    scenes: defaultScenes.map((label) => ({ ...EMPTY_SCENE, label })),
  });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof OptionDraft>(k: K, v: OptionDraft[K]) => setO({ ...o, [k]: v });
  const setScene = (i: number, k: keyof Scene, v: string) => set("scenes", o.scenes.map((s, j) => j === i ? { ...s, [k]: v } : s));
  const move = (i: number, d: number) => { const s = [...o.scenes]; const [x] = s.splice(i, 1); s.splice(i + d, 0, x); set("scenes", s); };
  const save = async () => { setBusy(true); try { await onSave({ ...o, scenes: o.scenes.filter((s) => s.visual.trim() || s.vo.trim() || s.on_screen.trim()) }); onClose(); } finally { setBusy(false); } };
  const words = o.scenes.map((s) => s.vo).join(" ").split(/\s+/).filter(Boolean).length;
  const reading = Math.round(words / 2.5);
  const sl = t.scene_label;
  const wasShared = initial && initial.status !== "draft";
  return (
    <Modal wide title={initial ? `Edit ${initial.label}` : "Add a script option"} onClose={onClose}
      actions={<><button className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={busy}>{busy ? <Spinner /> : <Icon.save />} {wasShared ? `Save as version ${initial!.version + 1}` : "Save"}</button></>}>
      {wasShared && <p className="banner info" style={{ marginTop: 8 }}>The client has already seen version {initial!.version}. Your changes will be saved as version {initial!.version + 1}, which you can send to them when it\'s ready. Version {initial!.version} stays in the history.</p>}
      <div className="grid2">
        <label className="field"><span className="label">Concept name</span><input type="text" value={o.title} onChange={(e) => set("title", e.target.value)} placeholder="e.g. Phone Active, Neend Off" /></label>
        {t.kind === "video" && <label className="field"><span className="label">Length (seconds){p.brief.duration_sec ? <em>brief says up to {String(p.brief.duration_sec)} sec</em> : null}</span><input type="number" min={1} value={o.duration_sec ?? ""} onChange={(e) => set("duration_sec", e.target.value ? Number(e.target.value) : null)} /></label>}
      </div>
      <label className="field"><span className="label">Hook <em>{t.kind === "video" ? "the first 2-3 seconds" : "the headline"}</em></span><input type="text" value={o.hook} onChange={(e) => set("hook", e.target.value)} /></label>
      <div className="field"><span className="label">Alternative hooks <em>optional</em></span>
        {o.alt_hooks.map((h, i) => <div className="row" key={i} style={{ flexWrap: "nowrap", marginBottom: 6 }}><input type="text" value={h} onChange={(e) => set("alt_hooks", o.alt_hooks.map((x, j) => j === i ? e.target.value : x))} /><button className="btn ghost icon sm" aria-label="Remove hook" onClick={() => set("alt_hooks", o.alt_hooks.filter((_, j) => j !== i))}><Icon.trash /></button></div>)}
        {o.alt_hooks.length < 6 && <button className="btn ghost sm" onClick={() => set("alt_hooks", [...o.alt_hooks, ""])}><Icon.plus /> Add another hook</button>}
      </div>
      <div className="grid2">
        <label className="field"><span className="label">Concept</span><textarea className="short" value={o.concept} onChange={(e) => set("concept", e.target.value)} /></label>
        <label className="field"><span className="label">Visual direction</span><textarea className="short" value={o.visual_direction} onChange={(e) => set("visual_direction", e.target.value)} placeholder="Model, setting, look, camera style" /></label>
      </div>
      <div className="field"><span className="label">{sl}s {t.kind === "video" && words > 0 && <em>{words} words of voiceover, about {reading} sec when spoken</em>}</span>
        <div className="scene-edit">
          {o.scenes.map((s, i) => (
            <div className="se-row" key={i}>
              <div className="se-head"><b>{sl} {i + 1}</b><input type="text" value={s.label} placeholder="Name, e.g. Hook" onChange={(e) => setScene(i, "label", e.target.value)} />
                <button className="btn ghost icon sm" disabled={i === 0} aria-label="Move up" onClick={() => move(i, -1)}>↑</button>
                <button className="btn ghost icon sm" disabled={i === o.scenes.length - 1} aria-label="Move down" onClick={() => move(i, 1)}>↓</button>
                <button className="btn ghost icon sm" aria-label={`Remove ${sl}`} onClick={() => set("scenes", o.scenes.filter((_, j) => j !== i))}><Icon.trash /></button></div>
              <div className="se-cols">
                <textarea className="short" placeholder="Visual" value={s.visual} onChange={(e) => setScene(i, "visual", e.target.value)} />
                <textarea className="short" placeholder={t.kind === "video" ? "Voiceover or dialogue" : "Copy"} value={s.vo} onChange={(e) => setScene(i, "vo", e.target.value)} />
                <textarea className="short" placeholder="On-screen text" value={s.on_screen} onChange={(e) => setScene(i, "on_screen", e.target.value)} />
              </div>
            </div>
          ))}
          <button className="btn sm" onClick={() => set("scenes", [...o.scenes, { ...EMPTY_SCENE }])}><Icon.plus /> Add {sl.toLowerCase()}</button>
        </div>
      </div>
      <div className="grid2">
        <label className="field"><span className="label">On-screen text in every {sl.toLowerCase()}</span><textarea className="short" value={o.on_screen_text} onChange={(e) => set("on_screen_text", e.target.value)} /></label>
        <label className="field"><span className="label">CTA</span><input type="text" value={o.cta} onChange={(e) => set("cta", e.target.value)} /></label>
      </div>
      <label className="field"><span className="label">Team notes <em>not shown to the client</em></span><textarea className="short" value={o.notes_internal || ""} onChange={(e) => set("notes_internal", e.target.value)} /></label>
    </Modal>
  );
}

// ------------------------------------------------------------------ comments

export function Thread({ comments, onPost, placeholder, allowInternal }: {
  comments: Comment[]; onPost?: (text: string, internal: boolean) => Promise<void>; placeholder?: string; allowInternal?: boolean;
}) {
  const [text, setText] = useState("");
  const [internal, setInternal] = useState(false);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest" }); }, [comments.length]);
  const KIND: Record<string, string> = { approve: "Approved", changes: "Changes requested", prefer: "Picked", note: "Note", comment: "" };
  return (
    <div className="thread">
      {comments.length === 0 && <p className="muted small">No messages yet.</p>}
      {comments.map((c) => (
        <div key={c.id} className={`msg r-${c.role} ${c.internal ? "internal" : ""}`}>
          <div className="msg-h"><b>{c.author}</b><span className={`role-tag r-${c.role}`}>{c.role === "client" ? "Client" : c.role === "kam" ? "Account manager" : "Creative team"}</span>
            {KIND[c.kind] && <Pill k={`k_${c.kind}`}>{KIND[c.kind]}{c.option_label ? ` · ${c.option_label}${c.version ? ` v${c.version}` : ""}` : ""}</Pill>}
            {!KIND[c.kind] && c.option_label && <span className="small muted">on {c.option_label}</span>}
            {c.internal && <span className="small muted">· Team only</span>}<span className="grow" /><time className="small muted">{timeAgo(c.at)}</time></div>
          {c.text && <p>{c.text}</p>}
        </div>
      ))}
      <div ref={end} />
      {onPost && (
        <form className="thread-form" onSubmit={async (e) => { e.preventDefault(); if (!text.trim()) return; setBusy(true); try { await onPost(text.trim(), internal); setText(""); } finally { setBusy(false); } }}>
          <textarea className="short" value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder || "Write a message…"} aria-label="Message" />
          <div className="row">
            {allowInternal && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={internal} onChange={(e) => setInternal(e.target.checked)} /> Team only (hidden from the client)</label>}
            <span className="grow" /><button className="btn sm primary" disabled={busy || !text.trim()}>{busy ? <Spinner /> : "Send"}</button>
          </div>
        </form>
      )}
    </div>
  );
}

export function useDebounced<T>(value: T, ms: number) {
  const [v, setV] = useState(value);
  useEffect(() => { const id = setTimeout(() => setV(value), ms); return () => clearTimeout(id); }, [value, ms]);
  return v;
}

export function useFilter<T>(items: T[], text: (x: T) => string, q: string) {
  return useMemo(() => { const s = q.trim().toLowerCase(); return s ? items.filter((x) => text(x).toLowerCase().includes(s)) : items; }, [items, q, text]);
}

// ------------------------------------------------------------------ in-app confirm / prompt (instead of browser pop-ups)

type AskOpts = { title: string; body?: ReactNode; confirm: string; danger?: boolean; input?: string; inputLabel?: string };
/** `const [ask, askUi] = useAsk();` then `if (await ask({...}))` — returns false on cancel, true (or the typed text) on confirm. */
export function useAsk(): [(o: AskOpts) => Promise<string | false>, ReactNode] {
  const [cur, setCur] = useState<(AskOpts & { resolve: (v: string | false) => void }) | null>(null);
  const [val, setVal] = useState("");
  const ask = (o: AskOpts) => new Promise<string | false>((resolve) => { setVal(o.input ?? ""); setCur({ ...o, resolve }); });
  const close = (v: string | false) => { cur?.resolve(v); setCur(null); };
  const ui = cur && (
    <Modal title={cur.title} onClose={() => close(false)}
      actions={<><button className="btn ghost" onClick={() => close(false)}>Cancel</button>
        <button className={`btn ${cur.danger ? "danger" : "primary"}`} autoFocus={cur.input === undefined} disabled={cur.input !== undefined && !val.trim()} onClick={() => close(cur.input !== undefined ? val.trim() : "ok")}>{cur.confirm}</button></>}>
      {cur.body && <div className="muted">{cur.body}</div>}
      {cur.input !== undefined && <label className="field"><span className="label">{cur.inputLabel}</span>
        <input type="text" autoFocus value={val} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && val.trim()) close(val.trim()); }} /></label>}
    </Modal>
  );
  return [ask, ui];
}

// ------------------------------------------------------------------ date picker (in the desk's look; replaces the browser's own)

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseIso = (v: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const WEEK = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** A date field: a button that opens a month calendar. Value and onChange use "YYYY-MM-DD" ("" for none), like <input type="date">.
 *  Keyboard: arrows move a day or a week, Page Up/Down a month, Home/End the week, Enter picks, Esc closes. */
export function DateInput({ value, onChange, id, style, placeholder = "Pick a date", "aria-label": ariaLabel }: {
  value: string; onChange: (v: string) => void; id?: string; style?: CSSProperties; placeholder?: string; "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const sel = parseIso(value);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const [focus, setFocus] = useState<Date>(sel || today);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);

  const place = () => {
    const r = btn.current?.getBoundingClientRect(); if (!r) return;
    const h = 368, w = 300, up = r.bottom + h + 8 > innerHeight && r.top > h + 8;
    setPos({ top: up ? r.top - h - 6 : r.bottom + 6, left: Math.max(8, Math.min(r.left, innerWidth - w - 8)), up });
  };
  useLayoutEffect(() => { if (open) { setFocus(sel || today); place(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { const t = e.target as Node; if (!pop.current?.contains(t) && !btn.current?.contains(t)) setOpen(false); };
    const re = () => place();
    document.addEventListener("mousedown", away); addEventListener("resize", re); addEventListener("scroll", re, true);
    return () => { document.removeEventListener("mousedown", away); removeEventListener("resize", re); removeEventListener("scroll", re, true); };
  }, [open]);
  useEffect(() => { if (open) pop.current?.querySelector<HTMLButtonElement>("button.ddp-day[tabindex='0']")?.focus(); }, [open, focus]);

  const pick = (d: Date | null) => { onChange(d ? iso(d) : ""); setOpen(false); btn.current?.focus(); };
  const move = (d: Date) => setFocus(d);
  const add = (days: number) => { const d = new Date(focus); d.setDate(d.getDate() + days); move(d); };
  const addMonths = (n: number) => { const d = new Date(focus); const day = d.getDate(); d.setDate(1); d.setMonth(d.getMonth() + n); d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate())); move(d); };
  const onKey = (e: RKeyboardEvent) => {
    const k = e.key, wd = (focus.getDay() + 6) % 7;
    const map: Record<string, () => void> = {
      ArrowLeft: () => add(-1), ArrowRight: () => add(1), ArrowUp: () => add(-7), ArrowDown: () => add(7),
      PageUp: () => addMonths(-1), PageDown: () => addMonths(1), Home: () => add(-wd), End: () => add(6 - wd),
      Escape: () => { setOpen(false); btn.current?.focus(); },
    };
    if (map[k]) { e.preventDefault(); map[k](); }
  };

  const first = new Date(focus.getFullYear(), focus.getMonth(), 1);
  const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
  const days = Array.from({ length: 42 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d; });
  const same = (a: Date | null, b: Date) => !!a && a.getTime() === b.getTime();
  const label = sel ? sel.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "";

  return (
    <span className="ddate" style={style}>
      <button ref={btn} id={id} type="button" className={`ddate-btn ${open ? "open" : ""}`} onClick={() => setOpen(!open)} aria-haspopup="dialog" aria-expanded={open}
        aria-label={ariaLabel ? `${ariaLabel}: ${label || "not set"}` : undefined}>
        <CalIcon /><span className={label ? "" : "ddate-ph"}>{label || placeholder}</span>
      </button>
      {value && <button type="button" className="ddate-x" onClick={() => onChange("")} aria-label="Clear the date" title="Clear"><Icon.close /></button>}
      {open && pos && createPortal(
        <div ref={pop} className={`ddp ${pos.up ? "up" : ""}`} style={{ top: pos.top, left: pos.left }} role="dialog" aria-label="Choose a date" onKeyDown={onKey}>
          <div className="ddp-head">
            <b aria-live="polite">{focus.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</b>
            <button type="button" className="ddp-nav" onClick={() => addMonths(-1)} aria-label="Previous month"><Icon.back /></button>
            <button type="button" className="ddp-nav" onClick={() => addMonths(1)} aria-label="Next month"><Icon.back /></button>
          </div>
          <div className="ddp-grid" role="grid">
            {WEEK.map((w) => <span key={w} className="ddp-wd" aria-hidden>{w}</span>)}
            {days.map((d) => {
              const out = d.getMonth() !== focus.getMonth(), f = same(focus, d);
              return (
                <button type="button" key={d.getTime()} tabIndex={f ? 0 : -1} className={`ddp-day ${out ? "out" : ""} ${same(sel, d) ? "on" : ""} ${same(today, d) ? "today" : ""}`}
                  onClick={() => pick(d)} aria-pressed={same(sel, d)} aria-label={d.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}>{d.getDate()}</button>
              );
            })}
          </div>
          <div className="ddp-foot">
            <button type="button" className="ddp-link" onClick={() => pick(null)}>Clear</button>
            <button type="button" className="ddp-today" onClick={() => pick(today)}>Today</button>
          </div>
        </div>, document.body)}
    </span>
  );
}

export function CalIcon() {
  return <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="3.5" y="5" width="17" height="15" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" /></svg>;
}
