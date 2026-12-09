"""Brief Desk: Generate Script.

One click runs ScriptStudio's own writer (the same pipeline, AI account and format as the ScriptStudio app) for each
deliverable of a submitted brief, two options per deliverable. Each run is an ordinary ScriptStudio job. The project
keeps only a small pointer per run on its deliverable (slot["gen"]); when a run finishes, its script becomes a draft
option on that deliverable, for the team to check and share as before. Nothing else in the workflow changes.

Finished runs are collected when someone looks at the project (or its generation status), so it survives restarts and
needs no extra worker.
"""
from __future__ import annotations

import uuid
from typing import Optional

from ..schemas import Job, JobInputs, JobStatus, Script, utcnow
from ..store import get_store
from . import catalog

OPTIONS_PER_DELIVERABLE = 2
DONE = {JobStatus.ready, JobStatus.needs_review, JobStatus.approved}

# what each pipeline step is called on screen
STEP_LABEL = {
    "ingest": "Reading the product page", "brief": "Reading the brief", "reconcile": "Checking the facts",
    "concepts": "Finding ideas", "beats": "Planning the story", "write": "Writing the script", "qc": "Checking the script",
    "one_pass": "Writing the script", "refine": "Writing the script",
}

_PLATFORM = {
    "Meta (Instagram + Facebook)": "instagram_reels", "Instagram only": "instagram_reels", "Facebook only": "meta_feed",
    "YouTube Shorts": "youtube_shorts", "YouTube": "youtube", "WhatsApp": "instagram_reels", "Google Ads": "meta_feed",
    "Amazon / Marketplace": "meta_feed", "Website / D2C store": "meta_feed",
}
_ASPECT = {"9:16 (Reel / Story)": "9:16", "4:5 (Feed portrait)": "4:5", "1:1 (Square)": "1:1", "16:9 (Landscape)": "16:9"}


def _text(v) -> str:
    if isinstance(v, bool):
        return "Yes" if v else "No"
    if isinstance(v, list):
        return ", ".join(str(x) for x in v if str(x).strip())
    if isinstance(v, dict):  # brand colours
        return "; ".join(f"{k.capitalize()}: {', '.join(x)}" for k, x in v.items() if x)
    return str(v or "").strip()


def brief_text(p: dict) -> str:
    """The whole brief as plain text, section by section, for the writer."""
    b, out = p.get("brief", {}), []
    for sec in catalog.SECTIONS:
        rows = [f"- {fd['label']}: {_text(b.get(fd['key']))}" for fd in catalog.type_fields(p["creative_type"])
                if fd["section"] == sec["id"] and catalog.visible(fd, b) and _text(b.get(fd["key"]))]
        if rows:
            out.append(f"{sec['title']}\n" + "\n".join(rows))
    return "\n\n".join(out)[:19000]


def job_inputs(p: dict, client_name: str, n: int) -> JobInputs:
    b = p.get("brief", {})
    links = [x for x in (b.get("product_links") or []) if str(x).strip()]
    if not links:
        raise ValueError("Add the product link to the brief first. The writer reads the product page.")
    lang = b.get("language_other") if b.get("language") == "Other" else b.get("language")
    lines = lambda k: [x.strip(" -•\t") for x in str(b.get(k) or "").splitlines() if x.strip(" -•\t")][:15]
    direction = str(b.get("script_direction") or "")
    if n > 1:
        direction += ("\n\n" if direction else "") + (
            f"This is option {chr(64 + n)} of several. Take a clearly different idea from the most obvious one: "
            "a different hook type, story and opening visual.")
    size = b.get("custom_size") if b.get("sizes") == "Custom size" else _ASPECT.get(str(b.get("sizes") or ""))
    t = catalog.TYPES[p["creative_type"]]
    return JobInputs(
        product_url=str(links[0]), extra_product_urls=[str(x) for x in links[1:5]],
        client_brief=brief_text(p), platform=_PLATFORM.get(str(b.get("platforms") or ""), "instagram_reels"),
        duration_sec=max(6, min(180, int(b.get("duration_sec") or 30))), aspect_ratio=(str(size)[:40] if size else None),
        creative_direction=direction[:5000], language=str(lang or "English")[:40],
        brand_name=client_name[:80] or None, logo_url=str(b.get("logo") or "")[:2000],
        brand_guidelines_url=str(b.get("brand_guidelines") or "")[:2000],
        asset_links=[str(b["product_media"])[:2000]] if b.get("product_media") else [],
        ad_type="Video" if t.get("kind") == "video" else "Static", key_usps=lines("key_highlights"),
        offer=str(b.get("offer") or "")[:120], cta=str(b.get("cta") or "")[:120],
        subtitles=bool(b.get("subtitles", True)),
        image_source="Client assets" if b.get("media_source") == catalog.RAW else "Web",
    )


def start(p: dict, slot_ids: list[str], client_name: str, by: str) -> list[str]:
    """Queue the runs for these deliverables. Returns the job ids. The caller saves the project."""
    from ..worker import TaskBody, dispatch
    store, jobs = get_store(), []
    for s in p.get("slots", []):
        if s["id"] not in slot_ids:
            continue
        runs = []
        for n in range(1, OPTIONS_PER_DELIVERABLE + 1):
            job = Job(id=uuid.uuid4().hex[:12], owner=f"desk:{by}"[:120], inputs=job_inputs(p, client_name, n))
            store.save_job(job)
            runs.append({"job_id": job.id, "n": n, "option_id": "", "status": "queued"})
            jobs.append(job)
        s["gen"] = {"runs": runs, "started_at": utcnow(), "by": by}
    for job in jobs:
        try:
            dispatch(TaskBody(job_id=job.id, action="generate", by=f"desk:{by}"))
        except Exception:  # the run stays queued; ScriptStudio's recovery picks interrupted jobs up again
            pass
    return [j.id for j in jobs]


def to_option(script: Script, job: Job) -> dict:
    """A ScriptStudio script as a Brief Desk script option (same fields the team edits by hand)."""
    scenes = []
    for sc in script.scenes[:30]:
        vo = "\n".join([*([sc.vo] if sc.vo else []), *(f"{d.character_id}: {d.line}" for d in sc.dialogue)])
        scenes.append({"label": (sc.label or f"Scene {sc.number}")[:120],
                       "visual": "\n".join(x for x in (sc.visual, sc.shot and f"Shot: {sc.shot}") if x)[:4000],
                       "vo": vo[:4000], "on_screen": (sc.on_screen_text or "")[:1000]})
    hooks = [h for h in (script.headline_options or []) if h.strip()]
    first = script.scenes[0] if script.scenes else None
    passed = bool(job.qc_history and job.qc_history[-1].passed)
    return {
        "title": script.title[:160],
        "hook": ((first.vo or first.on_screen_text) if first else (hooks[0] if hooks else script.logline))[:600],
        "alt_hooks": [h[:600] for h in hooks[:3]],
        "concept": "\n\n".join(x for x in (script.idea or script.logline, script.concept_summary) if x)[:4000],
        "visual_direction": "\n".join(x for x in (script.visual_style, script.look_and_texture, script.style) if x)[:4000],
        "scenes": scenes, "on_screen_text": (script.supporting_copy or "")[:2000],
        "cta": (script.cta.line if script.cta else "")[:300],
        "duration_sec": int(round(script.scenes[-1].end_sec)) if script.scenes else None,
        "notes_internal": (f"Written by ScriptStudio (run {job.id}). "
                           + ("Passed every check." if passed else "Check the flagged points before sharing.")
                           + ("\n\nProduction notes:\n- " + "\n- ".join(script.production_notes) if script.production_notes else ""))[:4000],
    }


def progress(job: Optional[Job]) -> tuple[str, str]:
    """(status, step) for one run: queued, running, done or failed, and what it is doing now."""
    if not job:
        return "failed", "The run was lost. Generate again."
    if job.status in DONE:
        return "done", "Ready"
    if job.status == JobStatus.failed:
        return "failed", (job.error or "The writer couldn't finish.")[:300]
    if job.status == JobStatus.queued:
        return "queued", "Waiting to start"
    ev = next((e for e in reversed(job.events) if e.status == "started"), None)
    return "running", STEP_LABEL.get(ev.stage if ev else "", "Writing") if ev else "Starting"


def collect(p: dict, author: str = "ScriptStudio") -> bool:
    """Bring finished runs in as draft options and refresh each run's status. Returns True if the project changed."""
    store, changed = get_store(), False
    for s in p.get("slots", []):
        g = s.get("gen")
        if not g:
            continue
        for r in g["runs"]:
            if r.get("option_id") or r.get("final"):
                continue
            job = store.get_job(r["job_id"])
            st, step = progress(job)
            if st == "done" and job and job.script and s["status"] != "approved":
                letter = chr(ord("A") + len(s["options"]) % 26)
                o = {"id": "o_" + uuid.uuid4().hex[:10], "label": f"Option {letter}", **to_option(job.script, job),
                     "status": "draft", "version": 1, "history": [], "created_by": author, "updated_at": utcnow(),
                     "shared_at": "", "generated": True}
                s["options"].append(o)
                r["option_id"], st, step = o["id"], "done", "Added as a draft"
                changed = True
            if st == "failed":
                r["final"] = True
            if (r["status"], r.get("step")) != (st, step):
                r["status"], r["step"] = st, step
                changed = True
        if all(r["status"] in ("done", "failed") for r in g["runs"]) and not g.get("finished_at"):
            g["finished_at"] = utcnow()
            changed = True
    return changed


def summary(p: dict) -> dict:
    """Generation status for the whole project, for the progress panel."""
    runs = [{**r, "slot_id": s["id"], "slot": s["title"]} for s in p.get("slots", []) for r in (s.get("gen") or {}).get("runs", [])]
    return {"runs": runs, "running": any(r["status"] in ("queued", "running") for r in runs),
            "done": sum(r["status"] == "done" for r in runs), "failed": sum(r["status"] == "failed" for r in runs),
            "total": len(runs)}
