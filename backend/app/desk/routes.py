"""Brief Desk API: client briefs → script options → client approval → production.

Separate from ScriptStudio's own jobs and sessions: its own accounts (Creative Admin, Sales/KAM, Client), its own
session header (X-Desk-Token) and its own storage collections (desk_*). Every rule about who can see or do what is
enforced here, not in the browser.

Statuses
  project: draft → submitted → (needs_info ↺) → active → delivered
  deliverable (slot): scripting → client_review ⇄ changes_requested → approved
  production (approved slots only): ready → assigned → in_progress → internal_review → delivered
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import threading
import time
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..auth import check_passcode
from ..config import settings
from ..schemas import utcnow
from ..store import get_store
from . import catalog

router = APIRouter(prefix="/api/desk")
HEADER = "X-Desk-Token"
_lock = threading.RLock()

Role = Literal["admin", "kam", "client"]
SLOT_STATES = ("scripting", "client_review", "changes_requested", "approved")
PROD_STATES = ("ready", "assigned", "in_progress", "internal_review", "delivered")
PROD_NAMES = {"ready": "Ready for production", "assigned": "Assigned", "in_progress": "In production",
              "internal_review": "Internal review", "delivered": "Delivered"}


def new_id(prefix: str) -> str:
    return f"{prefix}_{secrets.token_hex(5)}"


# ------------------------------------------------------------------ passwords & sessions

def hash_pw(pw: str, salt: Optional[str] = None) -> str:
    salt = salt or secrets.token_hex(8)
    dk = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 200_000)
    return f"{salt}${dk.hex()}"


def check_pw(pw: str, stored: str) -> bool:
    try:
        salt, _ = stored.split("$", 1)
    except ValueError:
        return False
    return hmac.compare_digest(hash_pw(pw, salt), stored)


def _sign(raw: bytes) -> str:
    return hmac.new(("desk:" + settings.session_secret).encode(), raw, hashlib.sha256).hexdigest()


def make_token(payload: dict) -> str:
    raw = base64.urlsafe_b64encode(json.dumps({**payload, "exp": int(time.time()) + 30 * 86400}).encode())
    return f"{raw.decode()}.{_sign(raw)}"


def read_token(token: str) -> Optional[dict]:
    try:
        raw, sig = token.rsplit(".", 1)
        if not hmac.compare_digest(sig, _sign(raw.encode())):
            return None
        data = json.loads(base64.urlsafe_b64decode(raw.encode()))
        return data if data.get("exp", 0) > time.time() else None
    except Exception:
        return None


class Actor(BaseModel):
    id: str
    name: str
    role: Role
    email: str = ""
    client_id: str = ""


def actor(request: Request) -> Actor:
    data = read_token(request.headers.get(HEADER, ""))
    if not data:
        raise HTTPException(401, "Please sign in to continue.")
    store = get_store()
    if data.get("role") == "client":
        c = store.get_doc("clients", data.get("client_id", ""))
        if not c or c.get("link_version") != data.get("lv") or c.get("archived"):
            raise HTTPException(401, "This review link no longer works. Ask your account manager to send a new one.")
        return Actor(id=f"client:{c['id']}", name=c.get("contact_name") or c["name"], role="client", client_id=c["id"])
    u = store.get_doc("users", data.get("uid", ""))
    if not u or not u.get("active", True) or u.get("pw_version", 0) != data.get("pv", 0):
        raise HTTPException(401, "You've been signed out. Please sign in again.")
    return Actor(id=u["id"], name=u["name"], role=u["role"], email=u["email"])


def require(*roles: str):
    def dep(a: Actor = Depends(actor)) -> Actor:
        if a.role not in roles:
            raise HTTPException(403, "Your account doesn't have access to this.")
        return a
    return dep


staff = require("admin", "kam")
admin = require("admin")


def public_user(u: dict) -> dict:
    return {k: u.get(k) for k in ("id", "name", "email", "role", "active", "created_at")}


# ------------------------------------------------------------------ auth endpoints

@router.get("/catalog")
def get_catalog():
    return catalog.public_catalog()


@router.get("/auth/state")
def auth_state():
    users = get_store().list_docs("users")
    return {"needs_setup": not any(u["role"] == "admin" for u in users),
            "passcode_required": bool(settings.admin_passcode)}


class SetupBody(BaseModel):
    passcode: str = ""
    name: str = Field(default="", max_length=80)
    email: str = Field(default="", max_length=160)
    password: str = Field(default="", max_length=200)


def _check_new_password(pw: str):
    if len(pw) < 8:
        raise HTTPException(422, "Use a password with at least 8 characters.")


def _check_email(email: str) -> str:
    email = email.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(422, "Enter a valid email address.")
    return email


@router.post("/auth/setup")
def setup(body: SetupBody):
    """Admin access with the server's ADMIN_PASSCODE: creates a Creative Admin account, or, for an email that already
    has one, resets its password and restores admin access (the recovery path). Without a passcode configured, only
    the very first admin can be created this way (local / development use)."""
    store = get_store()
    with _lock:
        users = store.list_docs("users")
        has_admin = any(u["role"] == "admin" for u in users)
        if settings.admin_passcode:
            if not check_passcode(body.passcode.strip()):
                raise HTTPException(403, "That passcode doesn't match. Check ADMIN_PASSCODE in the Render settings.")
        elif has_admin:
            raise HTTPException(403, "An admin account already exists. Ask an admin to add you under People.")
        email = _check_email(body.email)
        _check_new_password(body.password)
        u = next((x for x in users if x["email"] == email), None)
        if not u and not body.name.strip():
            raise HTTPException(422, "Add your name so the team knows who's who.")
        if u:
            u.update(role="admin", active=True, pw=hash_pw(body.password), pw_version=u.get("pw_version", 0) + 1)
            if body.name.strip():
                u["name"] = body.name.strip()
        else:
            u = {"id": new_id("u"), "name": body.name.strip(), "email": email, "role": "admin", "active": True,
                 "pw": hash_pw(body.password), "pw_version": 0, "created_at": utcnow()}
        store.put_doc("users", u["id"], u)
    return {"token": make_token({"uid": u["id"], "pv": u["pw_version"]}), "user": public_user(u)}


class LoginBody(BaseModel):
    email: str
    password: str


@router.post("/auth/login")
def login(body: LoginBody):
    email = body.email.strip().lower()
    u = next((x for x in get_store().list_docs("users") if x["email"] == email), None)
    if not u or not check_pw(body.password, u.get("pw", "")) or not u.get("active", True):
        raise HTTPException(401, "Email or password is incorrect.")
    return {"token": make_token({"uid": u["id"], "pv": u.get("pw_version", 0)}), "user": public_user(u)}


class LinkBody(BaseModel):
    key: str = Field(min_length=10, max_length=200)


@router.post("/auth/client-link")
def client_link(body: LinkBody):
    try:
        cid, secret = body.key.split(".", 1)
    except ValueError:
        raise HTTPException(401, "This review link is incomplete. Copy the full link from the message and try again.")
    c = get_store().get_doc("clients", cid)
    if not c or c.get("archived") or not c.get("link_hash") or \
            not hmac.compare_digest(hashlib.sha256(secret.encode()).hexdigest(), c["link_hash"]):
        raise HTTPException(401, "This review link no longer works. Ask your account manager to send a new one.")
    me = Actor(id=f"client:{cid}", name=c.get("contact_name") or c["name"], role="client", client_id=cid)
    return {"token": make_token({"role": "client", "client_id": cid, "lv": c["link_version"]}),
            "user": me.model_dump()}


@router.get("/me")
def me(a: Actor = Depends(actor)):
    return a.model_dump()


# ------------------------------------------------------------------ people: users, team, clients

class UserBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    email: str = Field(default="", max_length=160)
    role: Literal["admin", "kam"]
    password: str = Field(default="", max_length=200)
    active: bool = True


@router.get("/users")
def list_users(a: Actor = Depends(staff)):
    return sorted((public_user(u) for u in get_store().list_docs("users")), key=lambda u: u["name"].lower())


@router.post("/users")
def create_user(body: UserBody, a: Actor = Depends(admin)):
    _check_new_password(body.password)
    store = get_store()
    email = _check_email(body.email)
    with _lock:
        if any(u["email"] == email for u in store.list_docs("users")):
            raise HTTPException(409, "That email already has an account.")
        u = {"id": new_id("u"), "name": body.name.strip(), "email": email, "role": body.role, "active": True,
             "pw": hash_pw(body.password), "pw_version": 0, "created_at": utcnow()}
        store.put_doc("users", u["id"], u)
    return public_user(u)


@router.put("/users/{uid}")
def update_user(uid: str, body: UserBody, a: Actor = Depends(admin)):
    store = get_store()
    with _lock:
        u = store.get_doc("users", uid)
        if not u:
            raise HTTPException(404, "We couldn't find that account.")
        if uid == a.id and (body.role != "admin" or not body.active):
            raise HTTPException(400, "You can't remove your own admin access. Ask another admin to do it.")
        email = _check_email(body.email)
        if any(x["email"] == email and x["id"] != uid for x in store.list_docs("users")):
            raise HTTPException(409, "Another account already uses that email.")
        u.update(name=body.name.strip(), email=email, role=body.role, active=body.active)
        if body.password:
            _check_new_password(body.password)
            u["pw"] = hash_pw(body.password)
            u["pw_version"] = u.get("pw_version", 0) + 1
        store.put_doc("users", uid, u)
    return public_user(u)


class TeamBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    skill: str = Field(default="Designer", max_length=40)
    active: bool = True


@router.get("/team")
def list_team(a: Actor = Depends(admin)):
    return sorted(get_store().list_docs("team"), key=lambda t: t["name"].lower())


@router.post("/team")
def add_team(body: TeamBody, a: Actor = Depends(admin)):
    t = {"id": new_id("t"), **body.model_dump(), "created_at": utcnow()}
    get_store().put_doc("team", t["id"], t)
    return t


@router.put("/team/{tid}")
def update_team(tid: str, body: TeamBody, a: Actor = Depends(admin)):
    store = get_store()
    t = store.get_doc("team", tid)
    if not t:
        raise HTTPException(404, "We couldn't find that team member.")
    t.update(body.model_dump())
    store.put_doc("team", tid, t)
    return t


class ClientBody(BaseModel):
    name: str = Field(min_length=1, max_length=120)          # brand
    website: str = Field(default="", max_length=400)
    category: str = Field(default="", max_length=80)
    contact_name: str = Field(default="", max_length=80)
    contact_email: str = Field(default="", max_length=160)
    contact_phone: str = Field(default="", max_length=40)
    notes: str = Field(default="", max_length=4000)


def public_client(c: dict) -> dict:
    return {k: v for k, v in c.items() if k not in ("link_hash",)} | {"has_link": bool(c.get("link_hash"))}


@router.get("/clients")
def list_clients(a: Actor = Depends(staff)):
    return sorted((public_client(c) for c in get_store().list_docs("clients") if not c.get("archived")),
                  key=lambda c: c["name"].lower())


@router.post("/clients")
def create_client(body: ClientBody, a: Actor = Depends(staff)):
    store = get_store()
    with _lock:
        if any(c["name"].strip().lower() == body.name.strip().lower() and not c.get("archived")
               for c in store.list_docs("clients")):
            raise HTTPException(409, f"{body.name.strip()} is already on your client list.")
        c = {"id": new_id("c"), **body.model_dump(), "kam_id": a.id if a.role == "kam" else "",
             "link_hash": "", "link_version": 0, "created_at": utcnow()}
        store.put_doc("clients", c["id"], c)
    return public_client(c)


@router.put("/clients/{cid}")
def update_client(cid: str, body: ClientBody, a: Actor = Depends(staff)):
    store = get_store()
    c = store.get_doc("clients", cid)
    if not c:
        raise HTTPException(404, "We couldn't find that client.")
    c.update(body.model_dump())
    store.put_doc("clients", cid, c)
    return public_client(c)


@router.post("/clients/{cid}/link")
def make_client_link(cid: str, a: Actor = Depends(staff)):
    """A new private review link for the client. Any older link (and sessions opened from it) stops working."""
    store = get_store()
    with _lock:
        c = store.get_doc("clients", cid)
        if not c:
            raise HTTPException(404, "We couldn't find that client.")
        secret = secrets.token_urlsafe(24)
        c["link_hash"] = hashlib.sha256(secret.encode()).hexdigest()
        c["link_version"] = c.get("link_version", 0) + 1
        store.put_doc("clients", cid, c)
    return {"key": f"{cid}.{secret}"}


# ------------------------------------------------------------------ projects

class ProjectCreate(BaseModel):
    client_id: str
    title: str = Field(default="", max_length=160)
    creative_type: str
    tier: str = Field(default="", max_length=40)
    quantity: int = Field(ge=1, le=100)
    brief: dict = {}
    due_date: str = Field(default="", max_length=20)


class ProjectUpdate(BaseModel):
    title: Optional[str] = Field(default=None, max_length=160)
    tier: Optional[str] = Field(default=None, max_length=40)
    quantity: Optional[int] = Field(default=None, ge=1, le=100)
    brief: Optional[dict] = None
    due_date: Optional[str] = Field(default=None, max_length=20)
    kam_id: Optional[str] = None


def _clean_brief(ctype: str, brief: dict) -> dict:
    known = {fd["key"]: fd for fd in catalog.type_fields(ctype)}
    out = {}
    for k, v in (brief or {}).items():
        fd = known.get(k)
        if not fd:
            continue
        t = fd["type"]
        if t in ("urls", "multi", "checklist"):
            v = [str(x).strip()[:600] for x in (v or []) if str(x).strip()][:30] if isinstance(v, list) else []
        elif t == "toggle":
            v = None if v is None else bool(v)
        elif t == "number":
            try:
                v = None if v in ("", None) else max(fd.get("min", 0), min(fd.get("max", 10_000), int(v)))
            except (TypeError, ValueError):
                v = None
        else:
            v = str(v or "")[:6000]
        out[k] = v
    return out


def _slot(n: int, unit: str) -> dict:
    return {"id": new_id("s"), "n": n, "title": f"{unit.capitalize()} {n}", "status": "scripting", "options": [],
            "approved_option": "", "approved_at": "", "approved_by": "", "production": None}


def _log(p: dict, a: Actor, text: str, client_visible: bool = True):
    p.setdefault("activity", []).append({"at": utcnow(), "who": a.name, "role": a.role, "text": text,
                                         "client": client_visible})
    p["activity"] = p["activity"][-300:]
    p["updated_at"] = utcnow()


def _load(pid: str) -> dict:
    p = get_store().get_doc("projects", pid)
    if not p or p.get("deleted"):
        raise HTTPException(404, "We couldn't find that project. It may have been deleted.")
    return p


def _can_see(a: Actor, p: dict) -> bool:
    if a.role == "admin":
        return True
    if a.role == "kam":
        return True  # KAMs see every project (handovers, cover); edits are limited to drafts and their own
    return p["client_id"] == a.client_id and p["status"] != "draft"


def _derive(p: dict) -> None:
    slots = p.get("slots", [])
    if p["status"] in ("draft", "submitted", "needs_info"):
        return
    if slots and all((s.get("production") or {}).get("status") == "delivered" for s in slots):
        p["status"] = "delivered"
    else:
        p["status"] = "active"


def summarize(p: dict) -> dict:
    slots = p.get("slots", [])
    count = lambda st: sum(1 for s in slots if s["status"] == st)
    prod = [s["production"]["status"] for s in slots if s.get("production")]
    return {"scripting": count("scripting"), "client_review": count("client_review"),
            "changes_requested": count("changes_requested"), "approved": count("approved"),
            "in_production": sum(1 for x in prod if x != "delivered"), "delivered": prod.count("delivered"),
            "total": len(slots), "missing": len(catalog.missing_fields(p["creative_type"], p.get("brief", {})))}


def view(p: dict, a: Actor) -> dict:
    """The project as this person may see it."""
    p = json.loads(json.dumps(p))
    p["summary"] = summarize(p)
    p["missing"] = catalog.missing_fields(p["creative_type"], p.get("brief", {}))
    if a.role != "client":
        return p
    p.pop("kam_notes", None)
    p["activity"] = [x for x in p.get("activity", []) if x.get("client")]
    p["comments"] = [x for x in p.get("comments", []) if not x.get("internal")]
    for s in p.get("slots", []):
        s["options"] = [{k: v for k, v in o.items() if k not in ("notes_internal", "history", "created_by")}
                        for o in s["options"] if o["status"] not in ("draft", "archived")]
        pr = s.get("production")
        if pr:
            s["production"] = {"status": pr["status"], "due": pr.get("due", ""),
                               "delivery_link": pr.get("delivery_link", "") if pr["status"] == "delivered" else ""}
    return p


@router.get("/projects")
def list_projects(a: Actor = Depends(actor)):
    ps = [p for p in get_store().list_docs("projects") if not p.get("deleted") and _can_see(a, p)]
    clients = {c["id"]: c["name"] for c in get_store().list_docs("clients")}
    users = {u["id"]: u["name"] for u in get_store().list_docs("users")} if a.role != "client" else {}
    out = []
    for p in sorted(ps, key=lambda p: p.get("updated_at", ""), reverse=True):
        v = view(p, a)
        v.pop("activity", None)
        v["client_name"] = clients.get(p["client_id"], "")
        v["kam_name"] = users.get(p.get("kam_id", ""), "")
        out.append(v)
    return out


@router.post("/projects")
def create_project(body: ProjectCreate, a: Actor = Depends(staff)):
    if body.creative_type not in catalog.TYPES:
        raise HTTPException(422, "Choose a creative type.")
    store = get_store()
    c = store.get_doc("clients", body.client_id)
    if not c:
        raise HTTPException(404, "We couldn't find that client.")
    t = catalog.TYPES[body.creative_type]
    brief = {**t.get("defaults", {}), **_clean_brief(body.creative_type, body.brief)}
    p = {"id": new_id("p"), "client_id": c["id"], "kam_id": a.id, "creative_type": body.creative_type,
         "tier": body.tier, "quantity": body.quantity,
         "title": body.title.strip() or f"{c['name']} · {body.quantity} × {t['short']}",
         "brief": _clean_brief(body.creative_type, brief), "status": "draft", "info_request": "",
         "due_date": body.due_date, "slots": [], "comments": [], "activity": [],
         "created_at": utcnow(), "updated_at": utcnow(), "submitted_at": ""}
    _log(p, a, "created the project", client_visible=False)
    store.put_doc("projects", p["id"], p)
    return view(p, a)


@router.get("/projects/{pid}")
def get_project(pid: str, a: Actor = Depends(actor)):
    p = _load(pid)
    if not _can_see(a, p):
        raise HTTPException(404, "We couldn't find that project. It may have been deleted.")
    v = view(p, a)
    store = get_store()
    c = store.get_doc("clients", p["client_id"]) or {}
    v["client"] = public_client(c) if a.role != "client" else {"name": c.get("name", "")}
    if a.role != "client":
        kam = store.get_doc("users", p.get("kam_id", "")) or {}
        v["kam_name"] = kam.get("name", "")
    return v


@router.put("/projects/{pid}")
def update_project(pid: str, body: ProjectUpdate, a: Actor = Depends(staff)):
    store = get_store()
    with _lock:
        p = _load(pid)
        if body.brief is not None:
            before = p["brief"]
            p["brief"] = _clean_brief(p["creative_type"], {**before, **body.brief})
            if p["status"] not in ("draft",):
                changed = [fd["label"] for fd in catalog.type_fields(p["creative_type"])
                           if before.get(fd["key"]) != p["brief"].get(fd["key"])]
                if changed:
                    _log(p, a, "updated the brief: " + ", ".join(changed[:6]) + (f" and {len(changed) - 6} more" if len(changed) > 6 else ""),
                         client_visible=False)
        if body.title is not None:
            p["title"] = body.title.strip() or p["title"]
        if body.tier is not None:
            p["tier"] = body.tier
        if body.due_date is not None:
            p["due_date"] = body.due_date
        if body.kam_id is not None and a.role == "admin":
            p["kam_id"] = body.kam_id
        if body.quantity is not None and body.quantity != p["quantity"]:
            unit = catalog.TYPES[p["creative_type"]]["unit"]
            if p["slots"]:
                if body.quantity < len(p["slots"]):
                    removable = [s for s in p["slots"][body.quantity:] if not s["options"]]
                    if len(removable) != len(p["slots"]) - body.quantity:
                        raise HTTPException(409, "Some of those deliverables already have scripts, so the number can't go that low.")
                    p["slots"] = p["slots"][:body.quantity]
                else:
                    for n in range(len(p["slots"]) + 1, body.quantity + 1):
                        p["slots"].append(_slot(n, unit))
            _log(p, a, f"changed the number of {unit}s from {p['quantity']} to {body.quantity}")
            p["quantity"] = body.quantity
        p["updated_at"] = utcnow()
        store.put_doc("projects", pid, p)
    return view(p, a)


@router.post("/projects/{pid}/submit")
def submit_project(pid: str, a: Actor = Depends(staff)):
    store = get_store()
    with _lock:
        p = _load(pid)
        if p["status"] not in ("draft", "needs_info"):
            raise HTTPException(409, "This brief has already been submitted.")
        missing = catalog.missing_fields(p["creative_type"], p["brief"])
        if missing:
            raise HTTPException(422, "Fill in the required fields first: " + ", ".join(m["label"] for m in missing[:8]))
        resubmit = p["status"] == "needs_info"
        if not p["slots"]:
            unit = catalog.TYPES[p["creative_type"]]["unit"]
            p["slots"] = [_slot(n, unit) for n in range(1, p["quantity"] + 1)]
        p["status"] = "active"
        p["info_request"] = ""
        p["submitted_at"] = p.get("submitted_at") or utcnow()
        _log(p, a, "re-submitted the brief with the missing details" if resubmit
             else "submitted the brief")
        store.put_doc("projects", pid, p)
    return view(p, a)


class NoteBody(BaseModel):
    note: str = Field(min_length=1, max_length=4000)


@router.post("/projects/{pid}/request-info")
def request_info(pid: str, body: NoteBody, a: Actor = Depends(admin)):
    """Creative team sends a brief back to the KAM because something is missing or unclear."""
    store = get_store()
    with _lock:
        p = _load(pid)
        if p["status"] == "draft":
            raise HTTPException(409, "This brief hasn't been submitted yet.")
        p["status"] = "needs_info"
        p["info_request"] = body.note.strip()
        _log(p, a, f"sent the brief back for more details: {body.note.strip()}", client_visible=False)
        store.put_doc("projects", pid, p)
    return view(p, a)


@router.delete("/projects/{pid}")
def delete_project(pid: str, a: Actor = Depends(staff)):
    store = get_store()
    with _lock:
        p = _load(pid)
        if a.role == "kam" and (p["status"] != "draft" or p.get("kam_id") != a.id):
            raise HTTPException(403, "You can only delete your own briefs that haven't been submitted. Ask an admin to delete this one.")
        p["deleted"] = True
        store.put_doc("projects", pid, p)
    return {"ok": True}


# ------------------------------------------------------------------ script options (creative team)

class Scene(BaseModel):
    label: str = Field(default="", max_length=120)
    visual: str = Field(default="", max_length=4000)
    vo: str = Field(default="", max_length=4000)
    on_screen: str = Field(default="", max_length=1000)


class OptionBody(BaseModel):
    title: str = Field(default="", max_length=160)
    hook: str = Field(default="", max_length=600)
    alt_hooks: list[str] = Field(default=[], max_length=6)
    concept: str = Field(default="", max_length=4000)
    visual_direction: str = Field(default="", max_length=4000)
    scenes: list[Scene] = Field(default=[], max_length=30)
    on_screen_text: str = Field(default="", max_length=2000)
    cta: str = Field(default="", max_length=300)
    duration_sec: Optional[int] = Field(default=None, ge=1, le=600)
    notes_internal: str = Field(default="", max_length=4000)


def _find_slot(p: dict, sid: str) -> dict:
    s = next((s for s in p.get("slots", []) if s["id"] == sid), None)
    if not s:
        raise HTTPException(404, "We couldn't find that deliverable.")
    return s


def _find_option(s: dict, oid: str) -> dict:
    o = next((o for o in s["options"] if o["id"] == oid), None)
    if not o:
        raise HTTPException(404, "We couldn't find that script option.")
    return o


def _ready_for_scripts(p: dict):
    if p["status"] in ("draft",):
        raise HTTPException(409, "Submit the brief before adding scripts.")


CONTENT_KEYS = ("title", "hook", "alt_hooks", "concept", "visual_direction", "scenes", "on_screen_text", "cta",
                "duration_sec")


@router.post("/projects/{pid}/slots/{sid}/options")
def add_option(pid: str, sid: str, body: OptionBody, a: Actor = Depends(admin)):
    store = get_store()
    with _lock:
        p = _load(pid)
        _ready_for_scripts(p)
        s = _find_slot(p, sid)
        if s["status"] == "approved":
            raise HTTPException(409, "This deliverable already has an approved script.")
        letter = chr(ord("A") + len(s["options"]) % 26)
        o = {"id": new_id("o"), "label": f"Option {letter}", **body.model_dump(), "status": "draft", "version": 1,
             "history": [], "created_by": a.name, "updated_at": utcnow(), "shared_at": ""}
        s["options"].append(o)
        p["updated_at"] = utcnow()
        store.put_doc("projects", pid, p)
    return view(p, a)


@router.put("/projects/{pid}/slots/{sid}/options/{oid}")
def edit_option(pid: str, sid: str, oid: str, body: OptionBody, a: Actor = Depends(admin)):
    """Editing a script the client has already seen starts a new version; the old one is kept in history."""
    store = get_store()
    with _lock:
        p = _load(pid)
        s = _find_slot(p, sid)
        o = _find_option(s, oid)
        if o["status"] == "approved":
            raise HTTPException(409, "Approved scripts can't be edited.")
        new = body.model_dump()
        if o["status"] != "draft" and any(o.get(k) != new[k] for k in CONTENT_KEYS):
            o["history"].append({**{k: o.get(k) for k in CONTENT_KEYS}, "version": o["version"],
                                 "status": o["status"], "at": o["updated_at"]})
            o["version"] += 1
            o["status"] = "draft"
        o.update(new, updated_at=utcnow())
        p["updated_at"] = utcnow()
        store.put_doc("projects", pid, p)
    return view(p, a)


@router.post("/projects/{pid}/slots/{sid}/options/{oid}/archive")
def archive_option(pid: str, sid: str, oid: str, a: Actor = Depends(admin)):
    store = get_store()
    with _lock:
        p = _load(pid)
        s = _find_slot(p, sid)
        o = _find_option(s, oid)
        if o["status"] == "approved":
            raise HTTPException(409, "Approved scripts can't be removed.")
        if o["status"] == "draft" and o["version"] == 1:
            s["options"].remove(o)
        else:
            o["status"] = "archived"
        store.put_doc("projects", pid, p)
    return view(p, a)


class CopyBody(BaseModel):
    slot_ids: list[str] = Field(min_length=1, max_length=100)


@router.post("/projects/{pid}/slots/{sid}/options/{oid}/copy")
def copy_option(pid: str, sid: str, oid: str, body: CopyBody, a: Actor = Depends(admin)):
    """Reuse an option as a starting draft in other deliverables (no retyping the same base script)."""
    store = get_store()
    with _lock:
        p = _load(pid)
        o = _find_option(_find_slot(p, sid), oid)
        for tsid in body.slot_ids:
            t = _find_slot(p, tsid)
            if t["id"] == sid or t["status"] == "approved":
                continue
            letter = chr(ord("A") + len(t["options"]) % 26)
            t["options"].append({**{k: json.loads(json.dumps(o.get(k))) for k in CONTENT_KEYS},
                                 "notes_internal": o.get("notes_internal", ""), "id": new_id("o"),
                                 "label": f"Option {letter}", "status": "draft", "version": 1, "history": [],
                                 "created_by": a.name, "updated_at": utcnow(), "shared_at": ""})
        store.put_doc("projects", pid, p)
    return view(p, a)


class SlotTitle(BaseModel):
    title: str = Field(min_length=1, max_length=120)


@router.put("/projects/{pid}/slots/{sid}")
def rename_slot(pid: str, sid: str, body: SlotTitle, a: Actor = Depends(admin)):
    store = get_store()
    with _lock:
        p = _load(pid)
        _find_slot(p, sid)["title"] = body.title.strip()
        store.put_doc("projects", pid, p)
    return view(p, a)


class ShareBody(BaseModel):
    slot_ids: list[str] = Field(min_length=1, max_length=100)
    message: str = Field(default="", max_length=2000)


@router.post("/projects/{pid}/share")
def share(pid: str, body: ShareBody, a: Actor = Depends(admin)):
    """Sends every draft option in the chosen deliverables to the client for review."""
    store = get_store()
    with _lock:
        p = _load(pid)
        _ready_for_scripts(p)
        shared = 0
        for sid in body.slot_ids:
            s = _find_slot(p, sid)
            if s["status"] == "approved":
                continue
            drafts = [o for o in s["options"] if o["status"] == "draft"]
            if not drafts and not any(o["status"] in ("shared", "changes") for o in s["options"]):
                continue
            for o in drafts:
                if not (o.get("hook") or o.get("scenes") or o.get("concept")):
                    raise HTTPException(422, f"{o['label']} in {s['title']} is empty. Add a hook, concept or scenes before sharing.")
                o["status"] = "shared"
                o["shared_at"] = utcnow()
            s["status"] = "client_review"
            shared += 1
        if not shared:
            raise HTTPException(409, "There are no new script options to share in the deliverables you picked.")
        msg = f"shared scripts for {shared} deliverable{'s' if shared != 1 else ''} with the client"
        _log(p, a, msg + (f": {body.message.strip()}" if body.message.strip() else ""))
        if body.message.strip():
            p.setdefault("comments", []).append({"id": new_id("m"), "slot_id": "", "option_id": "", "kind": "note",
                                                 "text": body.message.strip(), "author": a.name,
                                                 "role": a.role, "at": utcnow(), "internal": False})
        store.put_doc("projects", pid, p)
    return view(p, a)


def _approve(p: dict, s: dict, o: dict, a: Actor, how: str):
    for x in s["options"]:
        if x is not o and x["status"] in ("shared", "changes", "draft"):
            x["status"] = "not_selected"
    o["status"] = "approved"
    s["status"] = "approved"
    s["approved_option"] = o["id"]
    s["approved_at"] = utcnow()
    s["approved_by"] = a.name
    s["production"] = {"status": "ready", "assignees": [], "due": p.get("due_date", ""), "delivery_link": "",
                       "notes": "", "updated_at": utcnow(), "history": [{"at": utcnow(), "status": "ready", "who": a.name}]}
    _log(p, a, f"{how} {o['label']} (v{o['version']}) for {s['title']}")


@router.post("/projects/{pid}/slots/{sid}/options/{oid}/approve-internal")
def approve_internal(pid: str, sid: str, oid: str, a: Actor = Depends(admin)):
    """For packages without client script approval (e.g. Quick Cut), or approval received outside the desk."""
    store = get_store()
    with _lock:
        p = _load(pid)
        s = _find_slot(p, sid)
        if s["status"] == "approved":
            raise HTTPException(409, "This deliverable is already approved.")
        o = _find_option(s, oid)
        _approve(p, s, o, a, "marked as approved (outside the desk)")
        _derive(p)
        store.put_doc("projects", pid, p)
    return view(p, a)


# ------------------------------------------------------------------ client feedback & approval

class FeedbackBody(BaseModel):
    option_id: str = ""
    kind: Literal["comment", "changes", "approve", "prefer"] = "comment"
    text: str = Field(default="", max_length=4000)
    internal: bool = False


@router.post("/projects/{pid}/slots/{sid}/feedback")
def feedback(pid: str, sid: str, body: FeedbackBody, a: Actor = Depends(actor)):
    store = get_store()
    with _lock:
        p = _load(pid)
        if not _can_see(a, p):
            raise HTTPException(404, "We couldn't find that project. It may have been deleted.")
        s = _find_slot(p, sid)
        o = None
        if body.option_id:
            o = _find_option(s, body.option_id)
            if a.role == "client" and o["status"] in ("draft", "archived"):
                raise HTTPException(404, "We couldn't find that script option.")
        text = body.text.strip()
        if body.kind in ("approve", "changes", "prefer"):
            if a.role != "client":
                raise HTTPException(403, "Only the client can approve scripts or request changes.")
            if s["status"] == "approved":
                raise HTTPException(409, "This deliverable is already approved.")
            if s["status"] not in ("client_review", "changes_requested"):
                raise HTTPException(409, "There's nothing to review here yet.")
            if not o:
                raise HTTPException(422, "Pick a script option first.")
        if body.kind == "changes" and not text:
            raise HTTPException(422, "Tell us what you'd like changed.")
        if body.kind == "comment" and not text:
            raise HTTPException(422, "Write a message first.")

        internal = body.internal and a.role != "client"
        if body.kind == "approve":
            _approve(p, s, o, a, "approved")
        elif body.kind == "changes":
            o["status"] = "changes"
            s["status"] = "changes_requested"
            _log(p, a, f"asked for changes to {o['label']} in {s['title']}")
        elif body.kind == "prefer":
            for x in s["options"]:
                x["preferred"] = x is o
            _log(p, a, f"picked {o['label']} for {s['title']}")
        if text or body.kind != "comment":
            p.setdefault("comments", []).append({
                "id": new_id("m"), "slot_id": sid, "option_id": body.option_id, "kind": body.kind, "text": text,
                "author": a.name, "role": a.role, "at": utcnow(), "internal": internal,
                "option_label": o["label"] if o else "", "version": o["version"] if o else None})
        _derive(p)
        p["updated_at"] = utcnow()
        store.put_doc("projects", pid, p)
    return view(p, a)


# ------------------------------------------------------------------ production (creative admin)

class ProductionBody(BaseModel):
    status: Literal["ready", "assigned", "in_progress", "internal_review", "delivered"]
    assignees: list[str] = Field(default=[], max_length=10)
    due: str = Field(default="", max_length=20)
    delivery_link: str = Field(default="", max_length=600)
    notes: str = Field(default="", max_length=4000)


@router.put("/projects/{pid}/slots/{sid}/production")
def update_production(pid: str, sid: str, body: ProductionBody, a: Actor = Depends(admin)):
    store = get_store()
    with _lock:
        p = _load(pid)
        s = _find_slot(p, sid)
        if s["status"] != "approved" or not s.get("production"):
            raise HTTPException(409, "Only client-approved scripts can go into production.")
        status = body.status
        if status == "ready" and body.assignees:
            status = "assigned"
        if status == "delivered" and not body.delivery_link.strip():
            raise HTTPException(422, "Add the delivery link (a Drive folder or file) before marking this delivered.")
        pr = s["production"]
        team = {t["id"]: t["name"] for t in store.list_docs("team")}
        unknown = [x for x in body.assignees if x not in team]
        if unknown:
            raise HTTPException(422, "That team member isn't on the list any more. Refresh and try again.")
        if pr["status"] != status:
            pr.setdefault("history", []).append({"at": utcnow(), "status": status, "who": a.name})
            _log(p, a, f"moved {s['title']} to {PROD_NAMES[status]}", client_visible=status in ("in_progress", "delivered"))
        if set(pr.get("assignees", [])) != set(body.assignees) and body.assignees:
            _log(p, a, f"assigned {s['title']} to " + ", ".join(team[x] for x in body.assignees), client_visible=False)
        pr.update(status=status, assignees=body.assignees, due=body.due, delivery_link=body.delivery_link.strip(),
                  notes=body.notes, updated_at=utcnow())
        _derive(p)
        store.put_doc("projects", pid, p)
    return view(p, a)


class CommentBody(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    internal: bool = False


@router.post("/projects/{pid}/comments")
def project_comment(pid: str, body: CommentBody, a: Actor = Depends(actor)):
    """A message about the whole project (not one deliverable)."""
    store = get_store()
    with _lock:
        p = _load(pid)
        if not _can_see(a, p):
            raise HTTPException(404, "We couldn't find that project. It may have been deleted.")
        p.setdefault("comments", []).append({"id": new_id("m"), "slot_id": "", "option_id": "", "kind": "comment",
                                             "text": body.text.strip(), "author": a.name, "role": a.role,
                                             "at": utcnow(), "internal": body.internal and a.role != "client"})
        p["updated_at"] = utcnow()
        store.put_doc("projects", pid, p)
    return view(p, a)
