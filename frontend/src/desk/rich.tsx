// Brand colours (primary and secondary, or pulled from a file) and voice dictation with spoken formatting commands.
import { Fragment, ReactNode, useEffect, useRef, useState } from "react";
import { Icon, useToast } from "../components/ui";
import { desk } from "./api";

// ------------------------------------------------------------------ colours

export type Palette = { primary?: string[]; secondary?: string[] };
const HEX = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi;

/** Briefs saved before the colour picker kept a plain list such as "#1B5E20, #F5F0E6": read those as primary colours. */
export function toPalette(v: unknown): Palette {
  if (typeof v === "string") return { primary: (v.match(HEX) || []).map((x) => x.toUpperCase()), secondary: [] };
  if (v && typeof v === "object") return v as Palette;
  return {};
}
const full = (c: string) => (c.length === 4 ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}` : c).toUpperCase();

export function PaletteInput({ value, onChange, id }: { value: unknown; onChange: (v: Palette) => void; id: string }) {
  const toast = useToast();
  const p = toPalette(value);
  const file = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof Palette, list: string[]) => onChange({ primary: p.primary || [], secondary: p.secondary || [], [k]: list });
  const extract = async (f: File) => {
    setBusy(true);
    try {
      const cols = await coloursFromFile(f);
      if (!cols.length) throw new Error("No colours found in that file. Try a PNG or JPG of the palette.");
      setFound(cols);
      if (!(p.primary || []).length && !(p.secondary || []).length) {
        onChange({ primary: cols.slice(0, 2), secondary: cols.slice(2, 5) });
        toast(`Found ${cols.length} colours. The main two are set as primary.`, "ok");
      }
    } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); if (file.current) file.current.value = ""; }
  };
  const all = [...(p.primary || []), ...(p.secondary || [])];
  return (
    <div className="dpal" id={id}>
      {(["primary", "secondary"] as const).map((k) => (
        <ColourRow key={k} label={k === "primary" ? "Primary" : "Secondary"} list={p[k] || []} onChange={(l) => set(k, l)} />
      ))}
      {all.length > 0 && <button type="button" className="linkbtn dpal-reset" onClick={() => { onChange({ primary: [], secondary: [] }); setFound([]); }}>Reset all colours</button>}
      <div className="dpal-file">
        <input ref={file} type="file" accept="image/*" hidden onChange={(e) => e.target.files?.[0] && extract(e.target.files[0])} />
        <button type="button" className="btn ghost sm" onClick={() => file.current?.click()} disabled={busy}><Icon.upload /> {busy ? "Reading the file…" : "Pull colours from a file"}</button>
        <span className="hint" style={{ margin: 0 }}>A palette, logo or brand-guide screenshot (PNG, JPG, SVG or WebP).</span>
      </div>
      {found.length > 0 && (
        <div className="dpal-found">
          <span className="small muted">From the file. Click a colour to add it:</span>
          <div className="dpal-swatches">
            {found.map((c) => (
              <span key={c} className="dpal-pick">
                <i style={{ background: c }} />{c}
                <button type="button" disabled={all.includes(c)} onClick={() => set("primary", [...(p.primary || []), c])}>Primary</button>
                <button type="button" disabled={all.includes(c)} onClick={() => set("secondary", [...(p.secondary || []), c])}>Secondary</button>
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

const HEX1 = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i;

/** A colour picker that only saves when confirmed: dragging in the picker just previews the colour. */
function ColourPop({ start, title, confirm, onDone, onClose }: { start: string; title: string; confirm: string; onDone: (c: string) => void; onClose: () => void }) {
  const [c, setC] = useState(full(start));
  const [txt, setTxt] = useState(full(start));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const out = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) onClose(); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    setTimeout(() => document.addEventListener("mousedown", out));
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", out); document.removeEventListener("keydown", esc); };
  }, [onClose]);
  const ok = HEX1.test(txt.trim());
  const save = () => { if (ok) { onDone(full(txt.trim().startsWith("#") ? txt.trim() : `#${txt.trim()}`)); onClose(); } };
  return (
    <div className="cpop card" ref={box} role="dialog" aria-label={title}>
      <b className="small">{title}</b>
      <div className="cpop-row">
        <label className="cpop-sw" style={{ background: ok ? full(txt.trim().startsWith("#") ? txt.trim() : `#${txt.trim()}`) : c }}>
          <input type="color" value={c} aria-label="Choose a colour" onChange={(e) => { const v = e.target.value.toUpperCase(); setC(v); setTxt(v); }} />
        </label>
        <input type="text" value={txt} maxLength={7} aria-label="Colour code" onChange={(e) => { setTxt(e.target.value); if (HEX1.test(e.target.value.trim())) setC(full(e.target.value.trim().startsWith("#") ? e.target.value.trim() : `#${e.target.value.trim()}`)); }}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} autoFocus />
      </div>
      <div className="cpop-act">
        <button type="button" className="btn sm ghost" onClick={onClose}>Cancel</button>
        <button type="button" className="btn sm primary" disabled={!ok} onClick={save}>{confirm}</button>
      </div>
    </div>
  );
}

function ColourRow({ label, list, onChange }: { label: string; list: string[]; onChange: (l: string[]) => void }) {
  const [txt, setTxt] = useState("");
  const [pop, setPop] = useState<number | "add" | null>(null);
  const add = (c: string) => { const h = full(c); if (!list.includes(h)) onChange([...list, h]); };
  const typed = () => { if (HEX1.test(txt.trim())) { add(txt.trim().startsWith("#") ? txt.trim() : `#${txt.trim()}`); setTxt(""); } };
  return (
    <div className="dpal-row">
      <span className="dpal-l">{label}</span>
      <div className="dpal-swatches">
        {list.map((c, i) => (
          <span key={c} className="dpal-chip cpop-wrap">
            <button type="button" className="dpal-sw" style={{ background: c }} title="Change colour" aria-label={`Change ${label.toLowerCase()} colour ${c}`} onClick={() => setPop(i)} />
            <span>{c}</span>
            <button type="button" aria-label={`Remove ${c}`} onClick={() => onChange(list.filter((_, j) => j !== i))}><Icon.close /></button>
            {pop === i && <ColourPop start={c} title={`Change ${label.toLowerCase()} colour`} confirm="Save"
              onDone={(v) => onChange(list.map((x, j) => (j === i ? v : x)).filter((x, j, a) => a.indexOf(x) === j))} onClose={() => setPop(null)} />}
          </span>
        ))}
        <span className="dpal-add cpop-wrap">
          <button type="button" className="dpal-sw add" title={`Pick a ${label.toLowerCase()} colour`} aria-label={`Pick a ${label.toLowerCase()} colour`} onClick={() => setPop("add")}><Icon.plus /></button>
          <input type="text" value={txt} placeholder="Hex code" aria-label={`Type a ${label.toLowerCase()} colour code`} maxLength={7}
            onChange={(e) => setTxt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); typed(); } }} onBlur={typed} />
          {pop === "add" && <ColourPop start="#6037D7" title={`Add a ${label.toLowerCase()} colour`} confirm="Add colour" onDone={add} onClose={() => setPop(null)} />}
        </span>
        {list.length > 1 && <button type="button" className="linkbtn dpal-clear" onClick={() => onChange([])}>Clear {label.toLowerCase()}</button>}
      </div>
    </div>
  );
}

/** The main colours of an image: pixels are bucketed, counted, and near-duplicates merged. Runs in the browser. */
async function coloursFromFile(f: File): Promise<string[]> {
  if (!f.type.startsWith("image/")) throw new Error("Use an image file: PNG, JPG, SVG or WebP.");
  if (f.size > 15_000_000) throw new Error("That file is too large. Use one under 15 MB.");
  // read as a data: URL (the site's security policy allows data: images, not blob: ones)
  const url = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(new Error("Couldn't read that file.")); r.readAsDataURL(f); });
  {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error("Couldn't open that image.")); i.src = url; });
    const s = Math.min(1, 160 / Math.max(img.naturalWidth || 160, img.naturalHeight || 160));
    const w = Math.max(1, Math.round((img.naturalWidth || 160) * s)), h = Math.max(1, Math.round((img.naturalHeight || 160) * s));
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
    const ctx = cv.getContext("2d")!; ctx.drawImage(img, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const n = new Map<number, [number, number, number, number]>();
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 128) continue; // skip transparent
      const key = (d[i] >> 4 << 8) | (d[i + 1] >> 4 << 4) | (d[i + 2] >> 4);
      const b = n.get(key) || [0, 0, 0, 0]; b[0] += d[i]; b[1] += d[i + 1]; b[2] += d[i + 2]; b[3]++; n.set(key, b);
    }
    const out: [number, number, number, number][] = [];
    for (const [r, g, b, c] of [...n.values()].sort((a, z) => z[3] - a[3])) {
      const col: [number, number, number, number] = [r / c, g / c, b / c, c];
      const near = out.find((o) => Math.hypot(o[0] - col[0], o[1] - col[1], o[2] - col[2]) < 40);
      if (near) near[3] += c; else out.push(col);
      if (out.length >= 24) break;
    }
    return out.sort((a, z) => z[3] - a[3]).slice(0, 8)
      .map(([r, g, b]) => `#${[r, g, b].map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`.toUpperCase());
  }
}

export function PaletteView({ value }: { value: unknown }) {
  const p = toPalette(value);
  return (
    <span className="dpal-view">
      {(["primary", "secondary"] as const).filter((k) => (p[k] || []).length).map((k) => (
        <span key={k}><small>{k === "primary" ? "Primary" : "Secondary"}</small>{(p[k] || []).map((c) => <span key={c} className="dpal-tag"><i style={{ background: c }} />{c}</span>)}</span>
      ))}
    </span>
  );
}

// ------------------------------------------------------------------ light formatting

/** Text colours the voice command "colour <name>" understands. */
export const TEXT_COLOURS: Record<string, string> = {
  red: "#d13a4a", orange: "#e8590c", yellow: "#b7791f", green: "#138a63", blue: "#2f6fd6", purple: "#6037d7", violet: "#6037d7",
  pink: "#d6336c", brown: "#8b5a2b", grey: "#6b7280", gray: "#6b7280", black: "#15161c",
};

/** Shows formatted text: "## " sections, "- " pointers, **bold**, ==highlight== and {red}coloured{/} words. Plain text shows as it was. */
export function RichText({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) { blocks.push(<ul key={`u${blocks.length}`}>{list.map((x, i) => <li key={i}>{inline(x)}</li>)}</ul>); list = []; } };
  text.split("\n").forEach((ln) => {
    const t = ln.trim();
    if (/^[-•*]\s+/.test(t)) { list.push(t.replace(/^[-•*]\s+/, "")); return; }
    flush();
    if (/^#{1,3}\s+/.test(t)) blocks.push(<h5 key={`h${blocks.length}`}>{inline(t.replace(/^#{1,3}\s+/, ""))}</h5>);
    else if (t) blocks.push(<p key={`p${blocks.length}`}>{inline(t)}</p>);
  });
  flush();
  return <div className="rtext">{blocks}</div>;
}

function inline(s: string): ReactNode {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|==(.+?)==|\{([a-z]+|#[0-9a-f]{3,6})\}(.+?)\{\/\}/gi;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    if (m[1]) out.push(<strong key={i++}>{inline(m[1])}</strong>);
    else if (m[2]) out.push(<mark key={i++} className="rhl">{inline(m[2])}</mark>);
    else out.push(<span key={i++} style={{ color: TEXT_COLOURS[m[3].toLowerCase()] || m[3] }}>{inline(m[4])}</span>);
    last = re.lastIndex;
  }
  if (last < s.length) out.push(s.slice(last));
  return <Fragment>{out}</Fragment>;
}

export const hasFormatting = (s: string) => /(^|\n)\s*([-•*]|#{1,3})\s|\*\*.+?\*\*|==.+?==|\{[a-z#0-9]+\}.+?\{\/\}/i.test(s);

/** Turns spoken words into formatted text. Commands: "pointer"/"next point"/"bullet", "new line", "new paragraph",
 *  "new section <title>", "bold … end bold", "highlight … end highlight", "colour red … end colour",
 *  and punctuation ("full stop", "comma", "question mark"). Everything else is kept as said. */
export function formatSpeech(raw: string): string {
  // a pause between phrases arrives as "\u0001": it ends a section title
  let s = ` ${raw.replace(/[ \t]+/g, " ").trim()} `;
  const W = (p: string) => new RegExp(`\\s+(?:${p})(?=\\s|$)`, "gi");
  s = s.replace(/\s+(?:bold|make bold)\s+(.+?)\s+(?:end bold|stop bold|unbold)(?=\s|$)/gi, (_m, t) => ` **${t.trim()}** `);
  s = s.replace(/\s+highlight\s+(.+?)\s+(?:end highlight|stop highlight)(?=\s|$)/gi, (_m, t) => ` ==${t.trim()}== `);
  s = s.replace(/\s+colou?r\s+([a-z]+)\s+(.+?)\s+(?:end colou?r|stop colou?r)(?=\s|$)/gi,
    (m, c, t) => (TEXT_COLOURS[c.toLowerCase()] ? ` {${c.toLowerCase()}}${t.trim()}{/} ` : m));
  const CMD = "full stop|period|comma|question mark|pointer|bullet|next point|new point|new line|next line|new paragraph|new section|section|heading";
  s = s.replace(new RegExp(`\\s+(?:new |add (?:a )?)?(?:section|heading)\\s+(.+?)(?:\\s+end (?:section|heading)|(?=\\s*\\u0001|\\s+(?:${CMD})(?=\\s|$)|\\s*$))`, "gi"),
    (_m, t: string) => {
      const w = t.trim().split(/\s+/);
      return w.length > 6 ? `\n\n## ${w.slice(0, 4).join(" ")}\n${w.slice(4).join(" ")} ` : `\n\n## ${t.trim()}\n`;
    });
  s = s.replace(/\u0001/g, " ");
  s = s.replace(W("full stop|period"), ".").replace(W("comma"), ",").replace(W("question mark"), "?")
    .replace(W("exclamation (?:mark|point)"), "!").replace(W("colon"), ":");
  s = s.replace(W("new paragraph"), "\n\n").replace(W("new line|next line"), "\n");
  s = s.replace(W("(?:add (?:a )?)?(?:pointer|bullet(?: point)?|next point|new point)"), "\n- ");
  return tidy(s);
}

/** Spacing, capitals and structure: one space between words, a capital at the start of each sentence, pointer
 *  and section, no space before punctuation, and a blank line around sections. */
export function tidy(s: string): string {
  const lines = s.replace(/[ \t]+/g, " ").replace(/ ([.,?!:])/g, "$1").split("\n").map((l) => l.trim());
  const out: string[] = [];
  for (const l of lines) {
    if (/^[.,?!:]+$/.test(l)) { const j = out.map((x) => x !== "").lastIndexOf(true); if (j >= 0 && !/^## /.test(out[j])) out[j] += l; continue; }
    if (!l) { if (out.length && out[out.length - 1] !== "") out.push(""); continue; }
    const cap = (x: string) => x.replace(/^((?:\*\*|==|\{[a-z#0-9]+\})?)([a-z])/, (_m, a, b) => a + b.toUpperCase())
      .replace(/([.?!]\s+(?:\*\*|==|\{[a-z#0-9]+\})?)([a-z])/g, (_m, a, b) => a + b.toUpperCase());
    if (/^#{1,3} /.test(l)) { if (out.length && out[out.length - 1] !== "") out.push(""); out.push(`## ${cap(l.replace(/^#{1,3} /, ""))}`); out.push(""); continue; }
    if (/^- ?/.test(l) && l.length > 1) { out.push(`- ${cap(l.replace(/^- ?/, ""))}`); continue; }
    out.push(cap(l));
  }
  while (out.length && out[out.length - 1] === "") out.pop();
  while (out.length && out[0] === "") out.shift();
  return out.join("\n");
}

// ------------------------------------------------------------------ dictation

type Rec = { start: () => void; stop: () => void; abort: () => void; continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null };
const SR = (): (new () => Rec) | null => {
  const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
};
export const canDictate = () => !!SR();

/** Live dictation into a text field: words appear as they are spoken and formatting commands are applied. */
/** Clean up spoken text: drop fillers and stutters, turn spoken lists ("first… then… also…") into bullets, fix spacing and capitals. */
export function smartTidy(s: string): string {
  let t = s.replace(/(^|[\s,])(?:um+|uh+|uhm+|erm+|hmm+|aa+h?)(?=[\s,.?!]|$)[,]?/gi, "$1")
    .replace(/\b(\w+)(?:\s+\1\b)+/gi, (m, w: string) => (/^(had|that|is|very|no|bye|so)$/i.test(w) ? m : w));
  const ord = /^(?:first(?:ly)?|second(?:ly)?|third(?:ly)?|fourth|next|then|also|plus|after that|finally|lastly|number \w+|point \w+)\b[,:]?\s*/i;
  t = t.split(/\n{2,}/).map((p) => {
    if (/^(## |- )/m.test(p)) return p;
    const sents = p.split(/(?<=[.?!])\s+/).filter((x) => x.trim());
    if (sents.filter((x) => ord.test(x.trim())).length < 2) return p;
    const lead: string[] = [], items: string[] = [];
    for (const x of sents) { if (ord.test(x.trim()) || items.length) items.push(x.trim().replace(ord, "")); else lead.push(x.trim()); }
    return [lead.join(" "), ...items.map((i) => `- ${i}`)].filter(Boolean).join("\n");
  }).join("\n\n");
  return tidy(t);
}

/** One mic, inside the field: speech appears in the field live; on stop it is tidied and spell-checked. Every change can be undone. */
export function Dictate({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const toast = useToast();
  const [on, setOn] = useState(false);
  const [state, setState] = useState<"" | "tidying" | "done">("");
  const [fixes, setFixes] = useState(0);
  const [help, setHelp] = useState(false);
  const before = useRef<string | null>(null);
  const rec = useRef<Rec | null>(null);
  const base = useRef("");
  const finals = useRef("");
  const want = useRef(false);
  const last = useRef(value);
  last.current = value;
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => () => { want.current = false; rec.current?.abort(); }, []);
  const write = (interim: string) => {
    const spoken = formatSpeech(`${finals.current} ${interim}`);
    const v = base.current ? (spoken ? `${base.current}\n\n${spoken}` : base.current) : spoken;
    last.current = v; onChange(v);
  };
  const finish = async () => {
    const raw = last.current;
    if (!raw.trim()) return;
    before.current = raw;
    const local = smartTidy(raw);
    onChange(local); last.current = local; setState("tidying");
    let n = local !== raw ? 1 : 0;
    try {
      const r = await desk.post<{ text: string; fixes: number }>("/polish", { text: local });
      if (last.current === local && r.text !== local) { cb.current(r.text); last.current = r.text; }
      n += r.fixes;
    } catch { /* spell-check is a bonus; the tidied text stays */ }
    setFixes(n); setState("done");
  };
  const start = () => {
    const C = SR();
    if (!C) return;
    const r = new C();
    r.continuous = true; r.interimResults = true; r.lang = "en-IN";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finals.current += ` ${t} \u0001`; else interim += ` ${t}`;
      }
      write(interim);
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") { want.current = false; toast("Allow the microphone for this site to dictate.", "error"); }
      else if (e.error !== "no-speech" && e.error !== "aborted") toast("Dictation stopped. Try again.", "error");
    };
    r.onend = () => { if (want.current) { try { r.start(); } catch { setOn(false); } } else setOn(false); };
    base.current = value.trim(); finals.current = ""; setState(""); before.current = null;
    want.current = true; rec.current = r; r.start(); setOn(true);
  };
  const stop = () => { want.current = false; rec.current?.stop(); write(""); setOn(false); finish(); };
  if (!canDictate()) return null;
  return (
    <>
      <div className="mic-ctl">
        <button type="button" className={`mic-btn ${on ? "on" : ""}`} onClick={on ? stop : start} aria-pressed={on}
          aria-label={on ? "Stop and tidy up" : "Speak instead of typing"} title={on ? "Stop and tidy up" : "Speak instead of typing"}>
          {on ? <span className="recdot" /> : <Icon.mic />}
        </button>
        <button type="button" className="mic-q" onClick={() => setHelp(!help)} aria-expanded={help} aria-label="Voice commands">?</button>
      </div>
      {(on || state || help) && <div className="mic-bar" aria-live="polite">
        {on && <span className="mic-live"><i /> Listening… speak naturally, then tap the mic to finish.</span>}
        {!on && state === "tidying" && <span className="mic-live">Tidying up spelling, grammar and layout…</span>}
        {!on && state === "done" && <span>Tidied up{fixes ? "" : " (nothing to fix)"}. Review and edit freely.
          {before.current !== null && <button type="button" className="linkbtn" onClick={() => { onChange(before.current!); before.current = null; setState(""); }}>Undo</button>}</span>}
        {help && <span className="mic-help">Say <b>“new point”</b> for a bullet, <b>“new section</b> Hook<b>”</b> for a heading, <b>“highlight</b> … <b>end highlight”</b>, <b>“bold</b> … <b>end bold”</b>, <b>“colour red</b> … <b>end colour”</b>, <b>“new line”</b>. Lists like “first… then… also…” become bullets on their own.</span>}
      </div>}
    </>
  );
}
