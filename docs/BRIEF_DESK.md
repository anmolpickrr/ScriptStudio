# Brief Desk (`/desk`)

A separate page in the same app for the brief → script → approval → production workflow. It has its own sign-in,
its own data (`desk_*` collections in the same database) and its own session header (`X-Desk-Token`). It changes
nothing in ScriptStudio's pages, jobs, guest workspaces or limits.

- Live: `https://anmolpickrr.github.io/ScriptStudio/desk` (and `/desk` on the Render URL).
- First run: open `/desk` → **Create a Creative Admin account** with the server's `ADMIN_PASSCODE`.
  Then add Sales/KAM accounts and production team members under **People**.

## Roles

| | Creative Admin | Sales / KAM | Client |
|---|---|---|---|
| Sign-in | Email + password | Email + password | Private review link (no password) |
| Clients & briefs | All | Create clients and briefs, edit own drafts | — |
| Scripts | Write options, versions, share, approve internally | Read, comment | Sees only shared options for their own brand |
| Approval | — | — | Approve, request changes, comment |
| Production bucket | Assign, track, deliver | Sees status | Sees status and the delivery link when delivered |
| Internal notes, drafts, team-only messages | Yes | Yes | Never sent to the browser |

A new client link switches the old one off immediately.

## Workflow and statuses

- **Project:** Brief in draft → In progress (submitted) ⇄ Needs info (admin sends it back to the KAM) → Delivered.
- **Each deliverable** (one per creative): Scripting → Pending approval → Revisions required ⇄ … → Approved.
  Editing a script the client has seen creates a new version; earlier versions are kept.
- **Production** (approved deliverables only): Ready for production → Assigned → In production → Internal review → Delivered
  (needs a delivery link).

## Look

Brief Desk has its own look. It is linked to the FASTRR family only by the two-bar mark: the logo, loader and favicon
(`frontend/public/brief-desk-icon.svg`, `frontend/src/desk/Mark.tsx`).
- **Colours:** the mark's blue (#6037D7) is the primary colour, on a soft slate-blue background with frosted panels,
  in light and dark.
- **Type:** headings use Bricolage Grotesque (shared with ScriptStudio); text uses Figtree.
- **Layout on desktop:** a slim icon rail (logo, New brief, pages, and **Write Script**, which opens ScriptStudio's
  new-script page; ScriptStudio then shows a **Brief Desk** button to come back). The active page's icon sits in a
  round notch cut into the rail's edge; names show as tooltips. The button at the foot expands the rail to show
  names beside the icons (and collapses it again); the choice is remembered. The header holds a search across all orders (press
  `/` to focus it) and the account menu.
- **Orders:** a big two-line greeting with live stats above it (today's date, open orders, due this week). Below it
  are tiles, each with a visual area on top and a label strip with a round action button: Up next as the large
  tile, four number tiles (each with a ring for its share of open orders) and Due this week. Views and filters are
  outlined pills.
- **Dates:** every date field opens Brief Desk's own calendar (keyboard: arrows, Page Up/Down, Enter, Esc). Below 1081px there is a slim header and
  a floating tab bar.
- **Motion:** the rail's notch slides between pages, the active highlight slides in the tab bar and in the Orders views. Pages rise in,
  rows fade in, numbers count up, and menus, dialogs and the order preview pop or slide in. All of this is switched off
  when the system asks for reduced motion.

The theme lives in `frontend/src/desk/theme.css` and applies only while Brief Desk is open (`html.desk-mode`), so
ScriptStudio's own pages keep their look.

The top of **Orders** has three parts. **Up next** is the one lime card: the order that most urgently needs your step,
with its next action. Next to it are four numbers, and each one opens its view. **Due this week** lists the next five
delivery dates. **Activity** is a timeline grouped by day. All of these use the existing `/orders` and `/activity`
endpoints; there is no new backend.

## Orders, reports and activity

The sidebar holds **My work** (what needs you now), **Orders** (every requirement), **Production**, **Reports**,
**Clients**, **People & access** and **Activity**. On a phone the same pages sit in the bottom tab bar and the account
menu.

- **Orders** is built for very large volumes (tested with 1,000,000 orders on Postgres: search ~60 ms, first page
  ~250 ms). Lists are paged on the server (25 to 200 rows) from an index table, `desk_orders`, kept in step with every
  save; `desk_events` holds the activity history. Both are rebuilt from the project documents if empty, or with
  `POST /api/desk/admin/reindex`.
- Filter by stage (click a number), view (needs action, with client, in production, overdue, delivered), creative type,
  client, account manager, due date and "only mine"; search by order, brand, product or account manager; sort by
  title, stage, due date or last update. Filters live in the URL, so a filtered list can be bookmarked or shared.
- Click a title (or press Enter) to open an order; click elsewhere on the row (or press Space) for a quick preview with
  what is still missing, the key brief facts, the delivery date and latest activity.
- **Bulk actions** on ticked rows (up to 500): set the delivery date, hand to an account manager, submit, duplicate,
  move production stage, delete. Each order is checked separately and the result says which were skipped and why.
- **Export CSV** downloads the current filtered list (up to 100,000 rows; staff only).
- **Reports**: briefs requested, approved and delivered per week, brief-to-approval time (median and 9 in 10), revision
  requests, where every order is now, and breakdowns by client, creative type and account manager.
- **Activity**: every action on every order, newest first, searchable.

## Platform and format

Each brief has one platform and one format. The platform list depends on the creative type (and YouTube 16:9 needs
the Studio Cut package); the format list shows only the sizes that platform supports for that type. If only one
format fits it is chosen automatically, and changing the platform clears a format that no longer fits.
**Custom size** is always offered last, for any platform; picking it asks for the size (pixels or a ratio) as a
required field. It is never chosen automatically.

AI UGC packages show their length as "up to" (Quick Cut up to 25s and so on). The **Custom** package has no set
length: the brief then asks for the video length in seconds (required).

**Brand colours** has Primary and Secondary rows: pick a colour, type a hex code, or pull colours from an image
(palette, logo or brand-guide screenshot; the main colours are found in the browser, nothing is uploaded).
Older briefs that kept a typed list show those codes as primary colours.

**Creative direction** can be dictated: words appear as they are spoken and spoken commands format them
("pointer", "new section …", "bold … end bold", "highlight … end highlight", "colour red … end colour", "new line",
"full stop"). Spacing and capitals are tidied as you go; a preview shows the result. Dictation uses the browser's
speech recognition (Chrome, Edge, Safari); in Chrome the audio is processed by Google's speech service.

When **Subtitles** is Yes, the brief also asks for the **subtitle language** (default: same as the voiceover;
"Other" asks which).

## Brief forms

`backend/app/desk/catalog.py` defines every creative type (AI UGC Video with the four reel packages, Static,
Carousel, AI Catalogue / 360°), its fields, which are required, which come from the client, and conditional fields
(e.g. model age only when a model is on screen). The form and the server-side validation both read it, so adding a
field there is the only change needed.

## Roles and permissions

| Role | Can do |
|---|---|
| Admin | Everything, including People & permissions |
| Account manager | Add clients, write, duplicate and submit briefs, follow approvals |
| Content writer | Write script options, send them to clients, ask for more details |
| Production | Update the production board and deliver files |

Everyone on the team can see every project; clients see only their own through their review link.
Admins invite people from **People → Invite someone**: the invitee gets a one-time link (valid 14 days) to choose
their own password. The link icon next to a person creates a new invite or a password-reset link.

The **main admin** is `DESK_OWNER_EMAIL` (set in `render.yaml`). That account is always an admin, and no other admin
can demote, deactivate or reset it. If the main admin is locked out, use **Admin passcode** on the sign-in page.

## One requirement per brief

Each brief is one creative. For a client ordering several near-identical creatives, finish one brief and use
**Duplicate** (up to 20 copies at once): every copy keeps the client, package, brief, links and voice notes, so only
the differences need editing. Duration and file format follow from the package and creative type; the voice follows
the model's gender; the approver defaults to the client's contact.

## Hand-off to the Tracker (video production)

When a script is approved (by the client or internally), Brief Desk hands the deliverable to production with no
re-typing:

- **Push**: if `TRACKER_WEBHOOK_URL` is set, it receives a `POST` with JSON `{"event": "script.approved", project,
  deliverable, client, creative_type, package, due_date, account_manager, approved_by, brief, script}`. The body is
  signed: `X-Desk-Signature: sha256=<HMAC-SHA256 of the body with TRACKER_WEBHOOK_SECRET>`. Three attempts, never
  blocks the approval.
- **Pull**: `GET /api/desk/handoff?since=<ISO time>` with `Authorization: Bearer <TRACKER_API_KEY>` and
  `X-Requested-With: scriptwright` returns every approved deliverable since that time, in the same shape.

The Tracker should treat `deliverable_id` as the unique key, so receiving the same event twice is harmless. Nothing in
the Tracker needs to change until it is ready to consume these events.

The **Approved scripts** panel on the Production page lists every approved script with its hand-off state:

| State | Meaning |
|---|---|
| Waiting for Tracker | `TRACKER_WEBHOOK_URL` isn't set yet; the script is queued and goes out once it is (or is pulled) |
| Sending | being delivered |
| In Tracker | the Tracker accepted it |
| Not sent | three attempts failed; **Resend** tries again (production permission) |

The current Tracker (Google Sheet + Apps Script) is not modified by Brief Desk. Adding a receiving action to it is a
separate change that needs the Tracker owner's approval.


## Brief → Scripts → Client review → Production

- **Navigation:** Briefs (every order, server-paged), Scripts (briefs being written, with the client or in revision) and Production are the three steps of one flow.
- **Project page:** a 4-step tracker shows where the brief is and the one next action. Clicking a step opens its tab.
- **Generate script** (admins and the creative team, after the brief is submitted) writes 2 draft options for each deliverable with no scripts, using ScriptStudio's pipeline and AI account. Progress (waiting, researching, writing, checking) updates live; drafts land on the Scripts tab and stay hidden from the client until shared. Failed drafts show why, with Try again.
- Review links, approval, revisions and the production hand-off are unchanged and carry the full brief. The Tracker is not touched.
- **Brief view:** two-column, with collapsible sections.

## Voice and style (creative direction)

- **One mic, inside the Creative direction box.** Speech appears in the box as you talk (the browser's free built-in speech recognition, no account). Tapping the mic again finishes: fillers ("um", "uh") and stutters are dropped, spoken lists ("first… then… also…") become bullets, spacing and capitals are fixed, then spelling and grammar are corrected with LanguageTool's free public API. Style is never rewritten. Undo restores exactly what was said. The text stays fully editable.
- The spell-check sends the dictated text to api.languagetool.org. Set `DESK_POLISH=off` on the server to keep everything in-house (the local tidy still runs). If the service is down or the text isn't English, the text is left as it is.
- The separate Record / Attach audio buttons are gone from Creative direction; older briefs with a voice note still play it. Brand-name pronunciation keeps its recorder, since the sound itself is the point.
- **Character & style** (AI UGC, Static, Carousel): Human / UGC, Cartoon / animated character, Human + cartoon, AI avatar, Product-focused / lifestyle, Other (describe it). Pick one or more; optional, so older briefs aren't affected.

## Guided brief (fast entry)

- **Start screen:** client, product link, creative type and package. With a link, the brief opens with the product name, price/offer and selling points already filled from the page.
- **Brand memory:** a new brief for an existing client copies the brand answers from that client's latest brief (logo, colours, guidelines, product media link, pronunciation, language, platforms and sizes, subtitles, voice, style, CTA, mandatory text, look, rules, approver). Only fields the new creative type has are copied; per-creative answers (product, model, idea) are never copied.
- **Accuracy:** name and price come from the page's structured data. Selling points are drafted by AI from the page text, and each is kept only if its supporting words appear on the page. Typed values are never overwritten. Every filled field carries a "From product page" / "From last brief" tag until someone changes it.
- **Four short steps:** Product › Look & format › Story › Brand & sign-off › Review. In each step, filled answers fold into one "N filled for you · Review" line, optional extras sit behind "Add more detail", and the step bar shows what's left per step. Review shows the whole brief, jumps to anything missing, and holds Submit.
- API: `POST /api/desk/projects/{id}/autofill {url}` (draft or needs-details briefs only; people who can write briefs).
