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
