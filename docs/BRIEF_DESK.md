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
