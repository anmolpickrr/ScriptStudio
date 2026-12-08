// The FASTRR two-bar mark from the Creative Ops Tracker: the same shapes and the same "dash in" animation, used here as
// Brief Desk's logo (sidebar, sign-in) and as its loader (looping). Colours come from --logo in desk theme.css.
import { useEffect, useId } from "react";

const TOP = "M434 150H233C212.013 150 195 167.013 195 188C195 208.987 212.013 226 233 226H434C454.987 226 472 208.987 472 188C472 167.013 454.987 150 434 150Z";
const BOTTOM = "M314 266H78C57.0132 266 40 283.013 40 304C40 324.987 57.0132 342 78 342H314C334.987 342 352 324.987 352 304C352 283.013 334.987 266 314 266Z";

export function Mark({ className = "", loop = false }: { className?: string; loop?: boolean }) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <svg className={`dmark ${loop ? "loop" : ""} ${className}`} viewBox="30 140 452 212" aria-hidden="true">
      <defs>
        <clipPath id={`c${id}`}><path d={TOP} /><path d={BOTTOM} /></clipPath>
        <linearGradient id={`t${id}`} x1="0" x2="1"><stop offset="0" className="mk-s0" /><stop offset="1" className="mk-s1" /></linearGradient>
        <linearGradient id={`h${id}`} x1="0" x2="1"><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset=".5" stopColor="#fff" stopOpacity=".8" /><stop offset="1" stopColor="#fff" stopOpacity="0" /></linearGradient>
      </defs>
      <rect className="sl sl1" x="-170" y="160" width="300" height="9" rx="4.5" fill={`url(#t${id})`} />
      <rect className="sl sl2" x="-230" y="244" width="360" height="7" rx="3.5" fill={`url(#t${id})`} />
      <rect className="sl sl3 lime" x="-120" y="214" width="220" height="6" rx="3" />
      <rect className="sl sl4" x="-260" y="350" width="330" height="8" rx="4" fill={`url(#t${id})`} />
      <rect className="lt lt1" x="20" y="176" width="190" height="24" rx="12" fill={`url(#t${id})`} />
      <rect className="lt lt2" x="-150" y="292" width="200" height="24" rx="12" fill={`url(#t${id})`} />
      <path className="lb lb1" d={TOP} />
      <path className="lb lb2" d={BOTTOM} />
      <g clipPath={`url(#c${id})`}><rect className="mk-shine" x="0" y="140" width="130" height="212" fill={`url(#h${id})`} /></g>
    </svg>
  );
}

/** Full-page loader: the mark on a loop, with an optional message underneath. */
export function DeskLoader({ children }: { children?: React.ReactNode }) {
  return (
    <div className="dboot" role="status" aria-live="polite">
      <Mark loop className="dboot-mark" />
      <span className="sr-only">Loading Brief Desk</span>
      {children && <div className="dboot-msg">{children}</div>}
    </div>
  );
}

/** While Brief Desk is open: the Tracker's palette (html.desk-mode) and the Tracker's favicon. Restored on leave. */
export function useDeskChrome() {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add("desk-mode");
    const links = [...document.querySelectorAll<HTMLLinkElement>("link[rel~='icon']")];
    const saved = links.map((l) => [l, l.href, l.media] as const);
    const href = `${import.meta.env.BASE_URL}brief-desk-icon.svg`;
    links.forEach((l) => { l.href = href; l.media = ""; });
    const meta = document.querySelector<HTMLMetaElement>("meta[name='theme-color']");
    const savedColor = meta?.content;
    return () => {
      root.classList.remove("desk-mode");
      saved.forEach(([l, h, m]) => { l.href = h; l.media = m; });
      if (meta && savedColor) meta.content = savedColor;
    };
  }, []);
}
