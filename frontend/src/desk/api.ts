// Brief Desk API client. Its own session (X-Desk-Token), kept apart from ScriptStudio's guest session.
import { API_BASE, ApiError } from "../api";

const KEY = "desk:token";
let mem = "";
export const getToken = () => { try { return localStorage.getItem(KEY) || mem; } catch { return mem; } };
export const setToken = (t: string) => { mem = t; try { t ? localStorage.setItem(KEY, t) : localStorage.removeItem(KEY); } catch { /* */ } };

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/desk${path}`, {
      method, credentials: "omit",
      headers: {
        "X-Requested-With": "scriptwright",
        ...(token ? { "X-Desk-Token": token } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  const text = await res.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const d = (data as { detail?: unknown })?.detail;
    if (res.status === 401 && token) window.dispatchEvent(new Event("desk:signedout"));
    throw new ApiError(res.status, typeof d === "string" ? d : `Request failed (${res.status})`);
  }
  return data as T;
}

export const desk = {
  get: <T>(p: string) => request<T>("GET", p),
  post: <T>(p: string, b: unknown = {}) => request<T>("POST", p, b),
  put: <T>(p: string, b: unknown) => request<T>("PUT", p, b),
  del: <T>(p: string) => request<T>("DELETE", p),
};

// ------------------------------------------------------------------ types
export type Role = "admin" | "kam" | "writer" | "production" | "client";
export type Perm = "people" | "clients" | "briefs" | "scripts" | "production";
export interface Me { id: string; name: string; role: Role; email: string; client_id: string; perms?: Perm[]; owner?: boolean }
/** What the signed-in person may do. The server enforces the same rules. */
export const can = (me: Me, p: Perm) => (me.perms || []).includes(p);

export type FieldType = "text" | "textarea" | "url" | "urls" | "select" | "multi" | "number" | "date" | "toggle" | "checklist" | "palette";
export interface Field {
  key: string; label: string; type: FieldType; required: boolean; section: string; options?: string[];
  help?: string; placeholder?: string; asset?: boolean; min?: number; max?: number; show_if?: Record<string, (string | boolean)[]>;
  audio?: boolean; default?: string; tier_options?: Record<string, string[]>; depends_on?: string; option_map?: Record<string, string[]>;
}
/** A select's choices right now: narrowed by package and by the field it depends on (same rule as the server). */
export function optionsFor(f: Field, tier: string, brief: Record<string, unknown>): string[] {
  let o = (f.options || []).filter((x) => !f.tier_options?.[x] || f.tier_options[x].includes(tier));
  if (f.option_map && f.depends_on) { const m = f.option_map[String(brief[f.depends_on] ?? "")] || []; o = m.filter((x) => o.includes(x)); }
  return o;
}
/** Keeps dependent choices valid after a change (a format that no longer fits the platform is replaced). */
export function fixDependents(t: CType, tier: string, brief: Record<string, unknown>) {
  const b = { ...brief };
  for (const f of t.fields) {
    if (f.type !== "select" || !(f.option_map || f.tier_options)) continue;
    const o = optionsFor(f, tier, b), cur = String(b[f.key] ?? "");
    const real = o.filter((x) => x !== "Custom size"); // never picked automatically, same as the server
    if (!o.includes(cur)) b[f.key] = real.length === 1 || cur ? real[0] || "" : "";
  }
  return b;
}
export interface Tier { id: string; label: string; max_sec?: number; script_approval?: boolean; hooks?: number; revisions?: number; tat?: string }
export interface CType { id: string; label: string; short: string; kind: string; unit: string; scene_label: string; desc: string; tiers: Tier[]; fields: Field[] }
export interface Catalog { sections: { id: string; title: string; desc: string }[]; types: CType[] }

export interface Scene { label: string; visual: string; vo: string; on_screen: string }
export type OptionStatus = "draft" | "shared" | "changes" | "approved" | "not_selected" | "archived";
export interface Option {
  id: string; label: string; title: string; hook: string; alt_hooks: string[]; concept: string; visual_direction: string;
  scenes: Scene[]; on_screen_text: string; cta: string; duration_sec: number | null; notes_internal?: string;
  status: OptionStatus; version: number; history?: (Partial<Option> & { at: string })[]; created_by?: string;
  updated_at: string; shared_at: string; preferred?: boolean;
}
export type ProdStatus = "ready" | "assigned" | "in_progress" | "internal_review" | "delivered";
export interface Production { status: ProdStatus; assignees?: string[]; due: string; delivery_link: string; notes?: string; updated_at?: string }
export type SlotStatus = "scripting" | "client_review" | "changes_requested" | "approved";
export interface Handoff { status: "queued" | "pending" | "sent" | "failed"; at: string; error?: string }
export interface Slot { handoff?: Handoff; id: string; n: number; title: string; status: SlotStatus; options: Option[]; approved_option: string; approved_at: string; approved_by: string; production: Production | null }
export interface Comment { id: string; slot_id: string; option_id: string; kind: string; text: string; author: string; role: Role; at: string; internal: boolean; option_label?: string; version?: number }
export interface Activity { at: string; who: string; role: Role; text: string }
export interface Summary { scripting: number; client_review: number; changes_requested: number; approved: number; in_production: number; delivered: number; total: number; missing: number }
export type ProjectStatus = "draft" | "submitted" | "needs_info" | "active" | "delivered";
export interface Project {
  id: string; client_id: string; kam_id: string; title: string; creative_type: string; tier: string; quantity: number;
  brief: Record<string, unknown>; status: ProjectStatus; info_request: string; due_date: string; slots: Slot[];
  comments: Comment[]; activity?: Activity[]; created_at: string; updated_at: string; submitted_at: string;
  summary: Summary; missing: { key: string; label: string; section: string; asset: boolean }[];
  client_name?: string; kam_name?: string; client?: Client; generation?: Generation; prefill?: Record<string, string>;
}
export interface GenRun { job_id: string; n: number; option_id: string; status: "queued" | "running" | "done" | "failed"; step?: string; slot_id: string; slot: string }
export interface Generation { runs: GenRun[]; running: boolean; done: number; failed: number; total: number }
export interface Client { id: string; name: string; website?: string; category?: string; contact_name?: string; contact_email?: string; contact_phone?: string; notes?: string; has_link?: boolean; created_at?: string; stats?: { orders: number; open: number; review: number; last: string } }
export interface DeskUser { id: string; name: string; email: string; role: Role; active: boolean; created_at: string; perms?: Perm[]; owner?: boolean; invited?: boolean; invite_key?: string }
export interface TeamMember { id: string; name: string; skill: string; active: boolean }

// ------------------------------------------------------------------ labels
export const ROLE_LABEL: Record<Role, string> = { admin: "Admin", kam: "Account manager", writer: "Content writer", production: "Production", client: "Client" };
export const ROLE_HELP: Record<Exclude<Role, "client">, string> = {
  admin: "Everything, including people and permissions.",
  kam: "Adds clients, writes and duplicates briefs, follows approvals.",
  writer: "Writes script options and sends them to clients.",
  production: "Runs the production board and delivers files.",
};
export const PROJECT_LABEL: Record<ProjectStatus, string> = { draft: "Draft", submitted: "Submitted", needs_info: "Needs details", active: "In progress", delivered: "Delivered" };
export const SLOT_LABEL: Record<SlotStatus, string> = { scripting: "Scripting", client_review: "Pending approval", changes_requested: "Revisions required", approved: "Approved" };
export const PROD_LABEL: Record<ProdStatus, string> = { ready: "Ready for production", assigned: "Assigned", in_progress: "In production", internal_review: "Internal review", delivered: "Delivered" };
export const OPTION_LABEL: Record<OptionStatus, string> = { draft: "Draft", shared: "Sent to client", changes: "Changes requested", approved: "Approved", not_selected: "Not chosen", archived: "Removed" };
export const PROD_ORDER: ProdStatus[] = ["ready", "assigned", "in_progress", "internal_review", "delivered"];

/** One word for where a deliverable is, across scripting and production. */
export function slotStage(s: Slot): { key: string; label: string } {
  if (s.status !== "approved" || !s.production) return { key: s.status, label: SLOT_LABEL[s.status] };
  return { key: `p_${s.production.status}`, label: PROD_LABEL[s.production.status] };
}

export function fmtDate(d: string) {
  if (!d) return "";
  const x = new Date(d.length === 10 ? d + "T00:00:00" : d);
  return isNaN(+x) ? d : x.toLocaleDateString("en-IN", { day: "numeric", month: "short" });
}
export function overdue(d: string) { return !!d && d < new Date().toISOString().slice(0, 10); }

export function visibleField(f: Field, brief: Record<string, unknown>) {
  const hit = (v: unknown, vals: string[]) => Array.isArray(v) ? v.some((x) => vals.includes(String(x))) : vals.includes(String(v ?? ""));
  return !f.show_if || Object.entries(f.show_if).every(([k, vals]) => hit(brief[k], vals.map(String)));
}
export function isEmpty(v: unknown) {
  if (v === undefined || v === null) return true;
  if (typeof v === "string") return !v.trim();
  if (Array.isArray(v)) return !v.filter((x) => String(x).trim()).length;
  if (typeof v === "object") return !Object.values(v as object).some((x) => (Array.isArray(x) ? x.length : !!x));
  return false;
}
// same rules as the server (catalog.valid_value): a link field needs a real link, not just a web address
const LINK = /^(https?:\/\/[^\s/]+\.\S+|[^\s/:]+\.[^\s/]+\/\S+)$/i;
const BARE_SITE = /^(https?:\/\/)?(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+\/?$/i;
export function validValue(f: Field, v: unknown): boolean {
  if (isEmpty(v)) return false;
  if (f.type === "url") return typeof v === "string" && LINK.test(v.trim());
  if (f.type === "urls") return Array.isArray(v) && v.some((x) => typeof x === "string" && LINK.test(x.trim()));
  if ((f.type === "text" || f.type === "textarea") && typeof v === "string") return !BARE_SITE.test(v.trim());
  return true;
}

export function missingOf(t: CType, brief: Record<string, unknown>) {
  return t.fields.filter((f) => f.required && visibleField(f, brief) && !(f.audio && brief[`${f.key}_audio`])
    && (f.type === "toggle" ? brief[f.key] === undefined || brief[f.key] === null : !validValue(f, brief[f.key])));
}

// ------------------------------------------------------------------ orders (indexed list)
export type Stage = "draft" | "needs_info" | "scripting" | "review" | "changes" | "ready" | "production" | "delivered";
export const STAGES: Stage[] = ["draft", "needs_info", "scripting", "review", "changes", "ready", "production", "delivered"];
export const STAGE_LABEL: Record<Stage, string> = { draft: "Draft", needs_info: "Needs details", scripting: "Scripting", review: "With client", changes: "Revisions", ready: "Ready for production", production: "In production", delivered: "Delivered" };
/** Pill colour key for each stage (matches the status colours used everywhere else). */
export const STAGE_KEY: Record<Stage, string> = { draft: "draft", needs_info: "needs_info", scripting: "scripting", review: "client_review", changes: "changes_requested", ready: "p_ready", production: "p_in", delivered: "p_delivered" };
export interface OrderRow {
  id: string; client_id: string; client_name: string; kam_id?: string; kam_name?: string; title: string; product: string;
  creative_type: string; tier: string; status: ProjectStatus; stage: Stage; due_date: string; created_at: string; updated_at: string;
  submitted_at: string; approved_at: string; delivered_at: string; total: number; n_approved: number; n_delivered: number;
  n_review: number; n_changes: number; revisions: number; handoff?: string;
}
export interface OrderPage { items: OrderRow[]; total: number; page: number; size: number; counts: Partial<Record<Stage, number>> }
export interface ActivityRow { at: string; project_id: string; title: string; who: string; role: Role; text: string }
