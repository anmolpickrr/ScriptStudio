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
import re
import secrets
import threading
import os
import time
import urllib.request
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from ..auth import check_passcode
from ..config import settings
from ..schemas import utcnow
from ..store import get_store
from . import catalog
from . import generate as gen
from . import polish as pol
from . import autofill as auto
from .index import STAGES, get_index, rebuild, row_of

router = APIRouter(prefix="/api/desk")
HEADER = "X-Desk-Token"
_lock = threading.RLock()

Role = Literal["admin", "kam", "writer", "production", "client"]
TeamRole = Literal["admin", "kam", "writer", "production"]
# What each team role may do. Everyone on the team can see every project; clients see only their own.
PERMS: dict[str, list[str]] = {
    "admin": ["people", "clients", "briefs", "scripts", "production"],
    "kam": ["clients", "briefs"],
    "writer": ["scripts"],
    "production": ["production"],
    "client": [],
}
INVITE_DAYS = 14


def owner_email() -> str:
    """The main admin (DESK_OWNER_EMAIL). Always an admin; only they can change their own account."""
    return os.environ.get("DESK_OWNER_EMAIL", "anmol.sharma@pickrr.com").strip().lower()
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


def need(perm: str):
    def dep(a: Actor = Depends(actor)) -> Actor:
        if perm not in PERMS.get(a.role, []):
            raise HTTPException(403, "Your role doesn't allow this. Ask an admin if you need access.")
        return a
    return dep


staff = require("admin", "kam", "writer", "production")
admin = require("admin")


def public_user(u: dict) -> dict:
    out = {k: u.get(k) for k in ("id", "name", "email", "role", "active", "created_at")}
    out["perms"] = PERMS.get(u.get("role", ""), [])
    out["owner"] = bool(owner_email()) and u.get("email") == owner_email()
    out["invited"] = bool(u.get("invite_hash")) and not u.get("pw")
    return out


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
    out = a.model_dump()
    out["perms"] = PERMS.get(a.role, [])
    out["owner"] = bool(owner_email()) and a.email == owner_email()
    return out


def _new_invite(u: dict) -> str:
    secret = secrets.token_urlsafe(24)
    u["invite_hash"] = hashlib.sha256(secret.encode()).hexdigest()
    u["invite_at"] = time.time()
    return f"{u['id']}.{secret}"


def _invited_user(key: str) -> dict:
    try:
        uid, secret = key.split(".", 1)
    except ValueError:
        raise HTTPException(401, "This invite link is incomplete. Copy the full link and try again.")
    u = get_store().get_doc("users", uid)
    if not u or not u.get("invite_hash") or not u.get("active", True) or \
            not hmac.compare_digest(hashlib.sha256(secret.encode()).hexdigest(), u["invite_hash"]):
        raise HTTPException(401, "This invite link no longer works. Ask an admin to send a new one.")
    if time.time() - u.get("invite_at", 0) > INVITE_DAYS * 86400:
        raise HTTPException(401, "This invite link has expired. Ask an admin to send a new one.")
    return u


class InviteBody(BaseModel):
    key: str = Field(min_length=10, max_length=200)
    password: str = Field(default="", max_length=200)


@router.post("/auth/invite/check")
def check_invite(body: InviteBody):
    u = _invited_user(body.key)
    return {"name": u["name"], "email": u["email"], "role": u["role"]}


@router.post("/auth/invite")
def accept_invite(body: InviteBody):
    """Someone opens their invite (or password reset) link and chooses a password."""
    _check_new_password(body.password)
    store = get_store()
    with _lock:
        u = _invited_user(body.key)
        u.update(pw=hash_pw(body.password), pw_version=u.get("pw_version", 0) + 1, invite_hash="", invite_at=0)
        store.put_doc("users", u["id"], u)
    return {"token": make_token({"uid": u["id"], "pv": u["pw_version"]}), "user": public_user(u)}


# ------------------------------------------------------------------ people: users, team, clients

class UserBody(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    email: str = Field(default="", max_length=160)
    role: TeamRole
    password: str = Field(default="", max_length=200)
    active: bool = True


@router.get("/users")
def list_users(a: Actor = Depends(staff)):
    return sorted((public_user(u) for u in get_store().list_docs("users")), key=lambda u: u["name"].lower())


@router.post("/users")
def create_user(body: UserBody, a: Actor = Depends(need("people"))):
    """Adds a team member. Without a password, they get an invite link to choose their own."""
    if body.password:
        _check_new_password(body.password)
    store = get_store()
    email = _check_email(body.email)
    with _lock:
        if any(u["email"] == email for u in store.list_docs("users")):
            raise HTTPException(409, "That email already has an account.")
        u = {"id": new_id("u"), "name": body.name.strip(), "email": email,
             "role": "admin" if email == owner_email() else body.role, "active": True,
             "pw": hash_pw(body.password) if body.password else "", "pw_version": 0, "created_at": utcnow()}
        key = "" if body.password else _new_invite(u)
        store.put_doc("users", u["id"], u)
    return {**public_user(u), "invite_key": key}


@router.post("/users/{uid}/invite")
def resend_invite(uid: str, a: Actor = Depends(need("people"))):
    """A fresh invite link. For someone who already has a password it works as a password-reset link."""
    store = get_store()
    with _lock:
        u = store.get_doc("users", uid)
        if not u:
            raise HTTPException(404, "We couldn't find that account.")
        if u.get("email") == owner_email() and a.email != owner_email():
            raise HTTPException(403, "Only the main admin can reset the main admin's password.")
        key = _new_invite(u)
        store.put_doc("users", uid, u)
    return {"invite_key": key}


@router.put("/users/{uid}")
def update_user(uid: str, body: UserBody, a: Actor = Depends(need("people"))):
    store = get_store()
    with _lock:
        u = store.get_doc("users", uid)
        if not u:
            raise HTTPException(404, "We couldn't find that account.")
        if uid == a.id and (body.role != "admin" or not body.active):
            raise HTTPException(400, "You can't remove your own admin access. Ask another admin to do it.")
        if u.get("email") == owner_email():
            if a.email != owner_email():
                raise HTTPException(403, "Only the main admin can change the main admin account.")
            if body.role != "admin" or not body.active:
                raise HTTPException(400, "The main admin always keeps admin access.")
        email = _check_email(body.email)
        if u.get("email") == owner_email() and email != owner_email():
            raise HTTPException(400, "The main admin's email is set on the server (DESK_OWNER_EMAIL), so it can't be changed here.")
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
def list_team(a: Actor = Depends(staff)):
    return sorted(get_store().list_docs("team"), key=lambda t: t["name"].lower())


@router.post("/team")
def add_team(body: TeamBody, a: Actor = Depends(need("people"))):
    t = {"id": new_id("t"), **body.model_dump(), "created_at": utcnow()}
    get_store().put_doc("team", t["id"], t)
    return t


@router.put("/team/{tid}")
def update_team(tid: str, body: TeamBody, a: Actor = Depends(need("people"))):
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
    store = get_store()
    n = get_index(store).client_counts()
    zero = {"orders": 0, "open": 0, "review": 0, "last": ""}
    return sorted(({**public_client(c), "stats": n.get(c["id"], zero)} for c in store.list_docs("clients") if not c.get("archived")),
                  key=lambda c: c["name"].lower())


@router.post("/clients")
def create_client(body: ClientBody, a: Actor = Depends(need("clients"))):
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
def update_client(cid: str, body: ClientBody, a: Actor = Depends(need("clients"))):
    store = get_store()
    c = store.get_doc("clients", cid)
    if not c:
        raise HTTPException(404, "We couldn't find that client.")
    renamed = c.get("name") != body.name
    c.update(body.model_dump())
    store.put_doc("clients", cid, c)
    if renamed:
        get_index(store).rename_client(cid, c["name"])
    return public_client(c)


@router.post("/clients/{cid}/link")
def make_client_link(cid: str, a: Actor = Depends(need("clients"))):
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
    quantity: int = Field(default=1, ge=1, le=100)
    brief: dict = {}
    due_date: str = Field(default="", max_length=20)


class ProjectUpdate(BaseModel):
    title: Optional[str] = Field(default=None, max_length=160)
    tier: Optional[str] = Field(default=None, max_length=40)
    quantity: Optional[int] = Field(default=None, ge=1, le=100)
    brief: Optional[dict] = None
    due_date: Optional[str] = Field(default=None, max_length=20)
    kam_id: Optional[str] = None


_HEX = re.compile(r"#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")


def _clean_palette(v) -> dict:
    """Brand colours as {primary: [...], secondary: [...]} of #hex codes. Older briefs kept a plain text list: its
    codes become the primary colours."""
    if isinstance(v, str):
        v = {"primary": _HEX.findall(v), "secondary": []}
    if not isinstance(v, dict):
        return {}
    out = {}
    for k in ("primary", "secondary"):
        seen = []
        for x in v.get(k) or []:
            m = _HEX.fullmatch(str(x).strip())
            c = m.group(0).upper() if m else ""
            if c and c not in seen:
                seen.append(c)
        if seen:
            out[k] = seen[:8]
    return out


def _clean_brief(ctype: str, brief: dict) -> dict:
    known = {fd["key"]: fd for fd in catalog.type_fields(ctype)}
    out = {}
    for k, v in (brief or {}).items():
        fd = known.get(k)
        if not fd:
            continue
        t = fd["type"]
        if t == "select" and isinstance(v, list):
            v = v[0] if v else ""
        if t in ("urls", "multi", "checklist"):
            v = [str(x).strip()[:600] for x in (v or []) if str(x).strip()][:30] if isinstance(v, list) else []
        elif t == "toggle":
            v = None if v is None else bool(v)
        elif t == "palette":
            v = _clean_palette(v)
        elif t == "number":
            try:
                v = None if v in ("", None) else max(fd.get("min", 0), min(fd.get("max", 10_000), int(v)))
            except (TypeError, ValueError):
                v = None
        else:
            v = str(v or "")[:6000]
        out[k] = v
    for k, fd in known.items():   # voice notes attached to a field (stored as a media id)
        a = (brief or {}).get(k + "_audio")
        if fd.get("audio") and isinstance(a, str) and a.startswith("m_"):
            out[k + "_audio"] = a[:40]
    return out


def _set_brief(p: dict, brief: dict) -> None:
    p["brief"] = catalog.derive(p["creative_type"], p.get("tier", ""), _clean_brief(p["creative_type"], brief))
    product = (p["brief"].get("product_name") or "").strip()
    if p.get("auto_title") and product:
        p["title"] = f"{p.get('client_name_at_create', '')} · {product}".strip(" ·")


def _slot(n: int, unit: str) -> dict:
    return {"id": new_id("s"), "n": n, "title": f"{unit.capitalize()} {n}", "status": "scripting", "options": [],
            "approved_option": "", "approved_at": "", "approved_by": "", "production": None}


def save_project(p: dict) -> None:
    """Saves the project document and keeps the order index and activity feed in step with it."""
    store = get_store()
    events = p.pop("_events", [])
    handoffs = p.pop("_handoffs", [])
    store.put_doc("projects", p["id"], p)
    c = store.get_doc("clients", p.get("client_id", "")) or {}
    k = store.get_doc("users", p.get("kam_id", "")) or {}
    idx = get_index(store)
    idx.upsert(row_of(p, c.get("name", ""), k.get("name", "")))
    for e in events:
        idx.add_event(p, e)
    for payload in handoffs:
        _send_handoff(payload)


def _log(p: dict, a: Actor, text: str, client_visible: bool = True):
    e = {"at": utcnow(), "who": a.name, "role": a.role, "text": text, "client": client_visible}
    p.setdefault("activity", []).append(e)
    p.setdefault("_events", []).append(e)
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
    if a.role != "client":
        return True  # the whole team sees every project (handovers, cover); edit rights depend on the role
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
        p["generation"] = gen.summary(p)
        return p
    for s in p.get("slots", []):
        s.pop("gen", None)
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
def list_projects(stages: str = "", limit: int = 300, a: Actor = Depends(actor)):
    """Full project documents for screens that need every deliverable (client home, production board). Bounded and
    picked through the index; the Orders list uses /orders instead."""
    store = get_store()
    f = _scope(a, {"stages": [x for x in stages.split(",") if x in STAGES]})
    rows = get_index(store).rows(f, limit=max(1, min(500, limit)))
    out = []
    for r in rows:
        p = store.get_doc("projects", r["id"])
        if not p or p.get("deleted") or not _can_see(a, p):
            continue
        v = view(p, a)
        v.pop("activity", None)
        v["client_name"] = r["client_name"]
        v["kam_name"] = r["kam_name"] if a.role != "client" else ""
        out.append(v)
    return out


def _scope(a: Actor, f: dict) -> dict:
    if a.role == "client":
        return {**f, "client_id": a.client_id, "visible_to_client": True, "kam_id": ""}
    return f


def _today() -> tuple[str, str]:
    import datetime as dt
    now = dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) + dt.timedelta(hours=5, minutes=30)  # IST
    return now.date().isoformat(), (now.date() + dt.timedelta(days=7)).isoformat()


def _filters(a: Actor, q: str, stage: str, type: str, client: str, kam: str, due: str, mine: bool, handoff: str = "") -> dict:
    today, week_end = _today()
    f = {"q": q.strip()[:80], "stages": [x for x in stage.split(",") if x in STAGES], "type": type, "client_id": client,
         "kam_id": a.id if mine else kam, "due": due, "today": today, "week_end": week_end, "handoff": handoff}
    return _scope(a, f)


@router.get("/orders")
def list_orders(q: str = "", stage: str = "", type: str = "", client: str = "", kam: str = "", due: str = "",
                mine: bool = False, handoff: str = "", sort: str = "updated", dir: str = "desc", page: int = 1, size: int = 50,
                a: Actor = Depends(actor)):
    """The Orders list: searched, filtered, sorted and paged in the database."""
    f = _filters(a, q, stage, type, client, kam, due, mine, handoff)
    out = get_index(get_store()).query(f, page=page, size=size, sort=sort, desc=dir != "asc")
    if a.role == "client":
        for r in out["items"]:
            r.pop("kam_id", None); r.pop("kam_name", None); r.pop("handoff", None)
    for r in out["items"]:
        r.pop("search", None)
    return out


@router.get("/orders.csv")
def export_orders(q: str = "", stage: str = "", type: str = "", client: str = "", kam: str = "", due: str = "",
                  mine: bool = False, a: Actor = Depends(staff)):
    import csv
    import io
    from fastapi.responses import Response
    rows = get_index(get_store()).rows(_filters(a, q, stage, type, client, kam, due, mine), limit=100_000)
    buf = io.StringIO()
    cols = ["id", "title", "client_name", "product", "creative_type", "tier", "stage", "kam_name", "due_date",
            "created_at", "submitted_at", "approved_at", "delivered_at", "revisions", "total", "n_delivered"]
    w = csv.writer(buf)
    w.writerow(["Order ID", "Order", "Client", "Product", "Type", "Package", "Stage", "Account manager", "Due",
                "Created", "Submitted", "First approved", "Delivered", "Revisions asked", "Creatives", "Delivered count"])
    for r in rows:
        w.writerow([("'" + v if isinstance(v, str) and v[:1] in "=+-@" else v) for v in (r.get(c, "") for c in cols)])
    return Response(buf.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="brief-desk-orders.csv"'})


class BulkBody(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=500)
    action: Literal["set_kam", "set_due", "production", "submit", "delete", "duplicate"]
    value: str = Field(default="", max_length=80)


@router.post("/orders/bulk")
def bulk_orders(body: BulkBody, a: Actor = Depends(staff)):
    """One action on many orders. Each order is checked on its own; the result says what happened to each."""
    perm = {"set_kam": "people", "set_due": "briefs", "production": "production", "submit": "briefs",
            "delete": "briefs", "duplicate": "briefs"}[body.action]
    if perm not in PERMS.get(a.role, []):
        raise HTTPException(403, "Your role doesn't allow this. Ask an admin if you need access.")
    store = get_store()
    if body.action == "set_kam":
        k = store.get_doc("users", body.value)
        if not k or k.get("role") not in ("admin", "kam") or not k.get("active", True):
            raise HTTPException(422, "Choose an active account manager.")
    if body.action == "production" and body.value not in PROD_STATES:
        raise HTTPException(422, "Choose a production stage.")
    done, skipped = [], []
    for pid in dict.fromkeys(body.ids):
        try:
            with _lock:
                p = _load(pid)
                if body.action == "set_kam":
                    p["kam_id"] = body.value
                    _log(p, a, f"handed this order to {k['name']}", client_visible=False)
                elif body.action == "set_due":
                    p["due_date"] = body.value
                    for s in p.get("slots", []):
                        if s.get("production") and s["production"]["status"] != "delivered":
                            s["production"]["due"] = body.value
                    _log(p, a, f"set the delivery date to {body.value or 'none'}", client_visible=False)
                elif body.action == "production":
                    moved = 0
                    for s in p.get("slots", []):
                        pr = s.get("production")
                        if pr and pr["status"] != body.value:
                            if body.value == "delivered" and not pr.get("delivery_link"):
                                continue
                            pr["status"] = body.value
                            pr["updated_at"] = utcnow()
                            pr.setdefault("history", []).append({"at": utcnow(), "status": body.value, "who": a.name})
                            moved += 1
                    if not moved:
                        raise HTTPException(409, "No approved creative to move (delivery needs a delivery link).")
                    _log(p, a, f"moved {moved} creative{'s' if moved > 1 else ''} to {PROD_NAMES[body.value]}")
                    _derive(p)
                elif body.action == "submit":
                    if p["status"] not in ("draft", "needs_info"):
                        raise HTTPException(409, "Already submitted.")
                    missing = catalog.missing_fields(p["creative_type"], p["brief"])
                    if missing:
                        raise HTTPException(422, f"{len(missing)} required fields empty")
                    if not p["slots"]:
                        unit = catalog.TYPES[p["creative_type"]]["unit"]
                        p["slots"] = [_slot(n, unit) for n in range(1, p["quantity"] + 1)]
                    p["status"] = "active"
                    p["info_request"] = ""
                    p["submitted_at"] = p.get("submitted_at") or utcnow()
                    _log(p, a, "submitted the brief")
                elif body.action == "delete":
                    if a.role != "admin" and (p["status"] != "draft" or p.get("kam_id") != a.id):
                        raise HTTPException(403, "Only your own drafts")
                    p["deleted"] = True
                elif body.action == "duplicate":
                    duplicate_project(pid, DuplicateBody(copies=1), a)
                    done.append(pid)
                    continue
                p["updated_at"] = utcnow()
                save_project(p)
            done.append(pid)
        except HTTPException as e:
            skipped.append({"id": pid, "reason": e.detail})
    return {"done": done, "skipped": skipped}


@router.get("/activity")
def activity(project: str = "", q: str = "", before: str = "", limit: int = 50, a: Actor = Depends(actor)):
    f = {"project_id": project, "q": q.strip()[:80]}
    if a.role == "client":
        f.update(client_id=a.client_id, client_only=True)
    return get_index(get_store()).events(f, before=before, limit=limit)


@router.get("/reports")
def reports(days: int = 90, a: Actor = Depends(staff)):
    import datetime as dt
    days = max(7, min(730, days))
    since = (dt.datetime.now(dt.timezone.utc).replace(tzinfo=None) - dt.timedelta(days=days)).date().isoformat()
    r = get_index(get_store()).report(since)
    waits = []
    for t in r.pop("timing"):
        try:
            d0 = dt.datetime.fromisoformat(t["submitted_at"][:19]); d1 = dt.datetime.fromisoformat(t["approved_at"][:19])
            waits.append((d1 - d0).total_seconds() / 86400)
        except ValueError:
            pass
    waits.sort()
    r["approval_days"] = {"count": len(waits), "median": round(waits[len(waits) // 2], 1) if waits else None,
                          "p90": round(waits[int(len(waits) * 0.9)], 1) if waits else None}
    r["since"] = since
    r["days"] = days
    return r


@router.post("/admin/reindex")
def reindex(a: Actor = Depends(admin)):
    return {"orders": rebuild(get_store())}


@router.post("/projects")
def create_project(body: ProjectCreate, a: Actor = Depends(need("briefs"))):
    if body.creative_type not in catalog.TYPES:
        raise HTTPException(422, "Choose a creative type.")
    store = get_store()
    c = store.get_doc("clients", body.client_id)
    if not c:
        raise HTTPException(404, "We couldn't find that client.")
    t = catalog.TYPES[body.creative_type]
    tier = body.tier if any(x["id"] == body.tier for x in t["tiers"]) else (t["tiers"][0]["id"] if t["tiers"] else "")
    # brand answers come from this client's last brief, so a repeat client only answers what's new
    mem = auto.brand_memory(store, get_index(store), {"id": "", "client_id": c["id"], "creative_type": body.creative_type})
    start = {**catalog.defaults(body.creative_type), "approver": c.get("contact_name", ""), **mem, **(body.brief or {})}
    p = {"id": new_id("p"), "client_id": c["id"], "kam_id": a.id, "creative_type": body.creative_type,
         "tier": tier, "quantity": body.quantity, "auto_title": not body.title.strip(), "client_name_at_create": c["name"],
         "title": body.title.strip() or f"{c['name']} · {t['short']}", "status": "draft", "info_request": "",
         "due_date": body.due_date, "slots": [], "comments": [], "activity": [],
         "created_at": utcnow(), "updated_at": utcnow(), "submitted_at": "",
         "prefill": {k: "last brief" for k in mem if k not in (body.brief or {})}}
    _set_brief(p, start)
    _log(p, a, "created the project", client_visible=False)
    save_project(p)
    return view(p, a)


def _collect(pid: str) -> dict:
    """Bring in any finished Generate Script runs, then return the project."""
    p = _load(pid)
    if any((s.get("gen") or {}).get("runs") and not (s.get("gen") or {}).get("finished_at") for s in p.get("slots", [])):
        with _lock:
            p = _load(pid)
            if gen.collect(p):
                p["updated_at"] = utcnow()
                save_project(p)
    return p


@router.get("/projects/{pid}")
def get_project(pid: str, a: Actor = Depends(actor)):
    p = _collect(pid)
    if auto.drop_bad_memory(p):  # one-off clean-up of values copied before brand memory was checked
        with _lock:
            q = _load(pid)
            if auto.drop_bad_memory(q):
                _set_brief(q, q["brief"])
                q["updated_at"] = utcnow()
                save_project(q)
        p = _collect(pid)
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
def update_project(pid: str, body: ProjectUpdate, a: Actor = Depends(need("briefs"))):
    store = get_store()
    with _lock:
        p = _load(pid)
        if body.tier is not None:
            p["tier"] = body.tier
            _set_brief(p, p["brief"])
        if body.title is not None and body.title.strip() and body.title.strip() != p["title"]:
            p["title"] = body.title.strip()
            p["auto_title"] = False
        if body.brief is not None:
            before = p["brief"]
            _set_brief(p, {**before, **body.brief})
            if p.get("prefill"):  # a value the user changed is theirs now, not "filled for you"
                p["prefill"] = {k: v for k, v in p["prefill"].items() if before.get(k) == p["brief"].get(k)}
            if p["status"] not in ("draft",):
                changed = [fd["label"] for fd in catalog.type_fields(p["creative_type"])
                           if before.get(fd["key"]) != p["brief"].get(fd["key"])]
                if changed:
                    _log(p, a, "updated the brief: " + ", ".join(changed[:6]) + (f" and {len(changed) - 6} more" if len(changed) > 6 else ""),
                         client_visible=False)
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
        save_project(p)
    return view(p, a)


@router.post("/projects/{pid}/submit")
def submit_project(pid: str, a: Actor = Depends(need("briefs"))):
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
        save_project(p)
    return view(p, a)


class NoteBody(BaseModel):
    note: str = Field(min_length=1, max_length=4000)


@router.post("/projects/{pid}/request-info")
def request_info(pid: str, body: NoteBody, a: Actor = Depends(need("scripts"))):
    """Creative team sends a brief back to the KAM because something is missing or unclear."""
    store = get_store()
    with _lock:
        p = _load(pid)
        if p["status"] == "draft":
            raise HTTPException(409, "This brief hasn't been submitted yet.")
        p["status"] = "needs_info"
        p["info_request"] = body.note.strip()
        _log(p, a, f"sent the brief back for more details: {body.note.strip()}", client_visible=False)
        save_project(p)
    return view(p, a)


@router.delete("/projects/{pid}")
def delete_project(pid: str, a: Actor = Depends(need("briefs"))):
    store = get_store()
    with _lock:
        p = _load(pid)
        if a.role != "admin" and (p["status"] != "draft" or p.get("kam_id") != a.id):
            raise HTTPException(403, "You can only delete your own briefs that haven't been submitted. Ask an admin to delete this one.")
        p["deleted"] = True
        save_project(p)
    return {"ok": True}


class DuplicateBody(BaseModel):
    copies: int = Field(default=1, ge=1, le=20)


@router.post("/projects/{pid}/duplicate")
def duplicate_project(pid: str, body: DuplicateBody, a: Actor = Depends(need("briefs"))):
    """Copies a brief as new drafts, so similar requirements only need their few differences edited."""
    store = get_store()
    with _lock:
        src = _load(pid)
        made = []
        for _ in range(body.copies):
            p = {k: json.loads(json.dumps(src[k])) for k in ("client_id", "creative_type", "tier", "quantity", "brief",
                                                               "due_date", "client_name_at_create") if k in src}
            p.update(id=new_id("p"), kam_id=a.id, title=f"{src['title']} (copy)", auto_title=False, status="draft",
                     info_request="", slots=[], comments=[], activity=[], created_at=utcnow(), updated_at=utcnow(),
                     submitted_at="", duplicated_from=src["id"])
            _log(p, a, f"created this brief as a copy of {src['title']}", client_visible=False)
            save_project(p)
            made.append({"id": p["id"], "title": p["title"]})
    return made


# ------------------------------------------------------------------ voice notes (pronunciation, rough ideas)

class MediaBody(BaseModel):
    data: str = Field(min_length=20, max_length=4_000_000)   # data:audio/...;base64,...  (about 3 MB)


@router.post("/media")
def upload_media(body: MediaBody, a: Actor = Depends(staff)):
    if not body.data.startswith("data:audio/") or ";base64," not in body.data[:80]:
        raise HTTPException(422, "Only audio files can be attached here.")
    mid = new_id("m")
    get_store().put_doc("media", mid, {"id": mid, "data": body.data, "by": a.id, "at": utcnow()})
    return {"id": mid}


@router.get("/media/{mid}")
def get_media(mid: str, a: Actor = Depends(staff)):
    m = get_store().get_doc("media", mid)
    if not m:
        raise HTTPException(404, "That recording is no longer available.")
    return {"data": m["data"]}


# ------------------------------------------------------------------ hand-off to the Tracker (video production)

def handoff_payload(p: dict, s: dict) -> dict:
    """Everything production needs once a script is approved, so nobody re-types it in the Tracker."""
    store = get_store()
    c = store.get_doc("clients", p["client_id"]) or {}
    kam = store.get_doc("users", p.get("kam_id", "")) or {}
    o = next((x for x in s["options"] if x["id"] == s.get("approved_option")), {})
    t = catalog.TYPES[p["creative_type"]]
    tier = next((x for x in t["tiers"] if x["id"] == p.get("tier")), {})
    return {"event": "script.approved", "project_id": p["id"], "deliverable_id": s["id"],
            "deliverable": s["title"], "project": p["title"], "client": c.get("name", ""),
            "creative_type": t["label"], "package": tier.get("label", ""), "due_date": (s.get("production") or {}).get("due") or p.get("due_date", ""),
            "account_manager": kam.get("name", ""), "approved_at": s.get("approved_at", ""),
            "approved_by": s.get("approved_by", ""), "brief": {k: v for k, v in p.get("brief", {}).items() if not k.endswith("_audio")},
            "script": {k: o.get(k) for k in ("label", "version", "title", "hook", "alt_hooks", "concept", "visual_direction",
                                               "scenes", "on_screen_text", "cta", "duration_sec")}}


def tracker_connected() -> bool:
    return bool(os.environ.get("TRACKER_WEBHOOK_URL", "").strip())


def _mark_handoff(pid: str, sid: str, status: str, error: str = "") -> None:
    with _lock:
        p = get_store().get_doc("projects", pid)
        if not p:
            return
        for s in p.get("slots", []):
            if s["id"] == sid:
                s["handoff"] = {"status": status, "at": utcnow(), "error": error[:300]}
        save_project(p)


def _send_handoff(payload: dict) -> None:
    """Sends an approved deliverable to the Tracker in the background. Until the Tracker is connected it waits in the
    queue ("queued"); the Production panel shows each item's status and can resend."""
    url = os.environ.get("TRACKER_WEBHOOK_URL", "").strip()
    if not url:
        return
    body = json.dumps(payload).encode()
    sig = hmac.new(os.environ.get("TRACKER_WEBHOOK_SECRET", "").encode(), body, hashlib.sha256).hexdigest()

    def go():
        err = ""
        for attempt in range(3):
            try:
                req = urllib.request.Request(url, data=body, method="POST", headers={
                    "Content-Type": "application/json", "X-Desk-Signature": "sha256=" + sig})
                urllib.request.urlopen(req, timeout=10).read()
                _mark_handoff(payload["project_id"], payload["deliverable_id"], "sent")
                return
            except Exception as e:  # noqa: BLE001 - the Tracker being down must never block an approval
                err = str(e)
                time.sleep(2 ** attempt)
        _mark_handoff(payload["project_id"], payload["deliverable_id"], "failed", err)
    threading.Thread(target=go, daemon=True).start()


@router.post("/projects/{pid}/slots/{sid}/handoff")
def resend_handoff(pid: str, sid: str, a: Actor = Depends(need("production"))):
    if not tracker_connected():
        raise HTTPException(409, "The Tracker isn't connected yet. Approved scripts wait in the queue and go out once it is.")
    with _lock:
        p = _load(pid)
        s = _find_slot(p, sid)
        if s["status"] != "approved":
            raise HTTPException(409, "Only approved scripts go to the Tracker.")
        s["handoff"] = {"status": "pending", "at": utcnow(), "error": ""}
        p.setdefault("_handoffs", []).append(handoff_payload(p, s))
        save_project(p)
    return view(p, a)


@router.get("/handoff")
def list_handoffs(request: Request, since: str = ""):
    """For the Tracker to pull approved deliverables (Authorization: Bearer TRACKER_API_KEY)."""
    key = os.environ.get("TRACKER_API_KEY", "")
    got = request.headers.get("Authorization", "").removeprefix("Bearer ").strip()
    if not key or not hmac.compare_digest(got, key):
        raise HTTPException(401, "A valid Tracker API key is required.")
    out = []
    for p in get_store().list_docs("projects"):
        if p.get("deleted"):
            continue
        for s in p.get("slots", []):
            if s["status"] == "approved" and s.get("approved_at", "") > since:
                out.append(handoff_payload(p, s))
    return sorted(out, key=lambda x: x["approved_at"])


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


class GenerateBody(BaseModel):
    slot_ids: list[str] = Field(default=[], max_length=200)


@router.post("/projects/{pid}/generate")
def generate_scripts(pid: str, body: GenerateBody, a: Actor = Depends(need("scripts"))):
    """Generate Script: ScriptStudio writes two options for each chosen deliverable (default: every deliverable
    that has no script yet and isn't already being written). They arrive as drafts for the team to check."""
    store = get_store()
    with _lock:
        p = _load(pid)
        if p["status"] in ("draft", "needs_info"):
            raise HTTPException(409, "Submit the brief before generating scripts.")
        busy = lambda s: any(r["status"] in ("queued", "running") for r in (s.get("gen") or {}).get("runs", []))
        ok_slot = lambda s: s["status"] in ("scripting", "changes_requested") and not busy(s)
        ids = [s["id"] for s in p["slots"] if ok_slot(s) and (s["id"] in body.slot_ids if body.slot_ids else
                                                               not [o for o in s["options"] if o["status"] != "archived"])]
        if not ids:
            raise HTTPException(409, "Every deliverable already has scripts or is being written. Pick one to write again.")
        c = store.get_doc("clients", p["client_id"]) or {}
        try:
            gen.start(p, ids, c.get("name", ""), a.name)
        except ValueError as e:
            raise HTTPException(422, str(e))
        n = len(ids) * gen.OPTIONS_PER_DELIVERABLE
        _log(p, a, f"started ScriptStudio on {len(ids)} deliverable{'s' if len(ids) > 1 else ''} ({n} script options)", client_visible=False)
        p["updated_at"] = utcnow()
        save_project(p)
    return {**view(p, a), "generation": gen.summary(p)}


@router.get("/projects/{pid}/generation")
def generation_status(pid: str, a: Actor = Depends(need("scripts"))):
    p = _collect(pid)
    return {"generation": gen.summary(p), "project": view(p, a)}


@router.post("/projects/{pid}/slots/{sid}/options")
def add_option(pid: str, sid: str, body: OptionBody, a: Actor = Depends(need("scripts"))):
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
        save_project(p)
    return view(p, a)


@router.put("/projects/{pid}/slots/{sid}/options/{oid}")
def edit_option(pid: str, sid: str, oid: str, body: OptionBody, a: Actor = Depends(need("scripts"))):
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
        save_project(p)
    return view(p, a)


@router.post("/projects/{pid}/slots/{sid}/options/{oid}/archive")
def archive_option(pid: str, sid: str, oid: str, a: Actor = Depends(need("scripts"))):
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
        save_project(p)
    return view(p, a)


class CopyBody(BaseModel):
    slot_ids: list[str] = Field(min_length=1, max_length=100)


@router.post("/projects/{pid}/slots/{sid}/options/{oid}/copy")
def copy_option(pid: str, sid: str, oid: str, body: CopyBody, a: Actor = Depends(need("scripts"))):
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
        save_project(p)
    return view(p, a)


class SlotTitle(BaseModel):
    title: str = Field(min_length=1, max_length=120)


@router.put("/projects/{pid}/slots/{sid}")
def rename_slot(pid: str, sid: str, body: SlotTitle, a: Actor = Depends(need("scripts"))):
    store = get_store()
    with _lock:
        p = _load(pid)
        _find_slot(p, sid)["title"] = body.title.strip()
        save_project(p)
    return view(p, a)


class ShareBody(BaseModel):
    slot_ids: list[str] = Field(min_length=1, max_length=100)
    message: str = Field(default="", max_length=2000)


@router.post("/projects/{pid}/share")
def share(pid: str, body: ShareBody, a: Actor = Depends(need("scripts"))):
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
        save_project(p)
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
    s["handoff"] = {"status": "pending" if tracker_connected() else "queued", "at": utcnow(), "error": ""}
    p.setdefault("_handoffs", []).append(handoff_payload(p, s))


@router.post("/projects/{pid}/slots/{sid}/options/{oid}/approve-internal")
def approve_internal(pid: str, sid: str, oid: str, a: Actor = Depends(need("scripts"))):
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
        save_project(p)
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
        save_project(p)
    return view(p, a)


# ------------------------------------------------------------------ production (creative admin)

class ProductionBody(BaseModel):
    status: Literal["ready", "assigned", "in_progress", "internal_review", "delivered"]
    assignees: list[str] = Field(default=[], max_length=10)
    due: str = Field(default="", max_length=20)
    delivery_link: str = Field(default="", max_length=600)
    notes: str = Field(default="", max_length=4000)


@router.put("/projects/{pid}/slots/{sid}/production")
def update_production(pid: str, sid: str, body: ProductionBody, a: Actor = Depends(need("production"))):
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
        save_project(p)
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
        save_project(p)
    return view(p, a)


class PolishBody(BaseModel):
    text: str = Field(max_length=15000)


@router.post("/polish")
def polish_text(body: PolishBody, a: Actor = Depends(actor)):
    """Fix spelling and grammar in dictated text. Returns the text unchanged if the free checker is unavailable."""
    text, fixes = pol.polish(body.text)
    return {"text": text, "fixes": fixes}


class AutofillBody(BaseModel):
    url: str = Field(min_length=4, max_length=2000)


@router.post("/peek")
def peek_link(body: AutofillBody, a: Actor = Depends(need("briefs"))):
    """Start reading a product link as soon as it's pasted, so the brief opens already filled in."""
    try:
        from ..netsafe import check_url
        check_url(body.url.strip())
    except ImportError:
        pass
    except Exception as e:  # noqa: BLE001 - an unsafe or malformed link: the brief step will say why
        return {"ok": False, "note": str(e)}
    auto._POOL.submit(auto.read_page, body.url.strip())
    return {"ok": True}


@router.post("/projects/{pid}/autofill")
def autofill_from_link(pid: str, body: AutofillBody, a: Actor = Depends(need("briefs"))):
    """Read the product page and fill the empty product fields. Values the user typed are never replaced."""
    p = _load(pid)
    if p["status"] not in ("draft", "needs_info"):
        raise HTTPException(409, "This brief is already submitted. Edit the fields directly.")
    found = auto.read_page(body.url.strip())
    with _lock:
        p = _load(pid)
        brief, prefill = dict(p["brief"]), dict(p.get("prefill") or {})
        keys = {fd["key"] for fd in catalog.type_fields(p["creative_type"])}
        if catalog._empty(brief.get("product_links")):
            brief["product_links"] = [body.url.strip()]
        done = auto.merge(brief, found["fields"], "product page", prefill, keys)
        _set_brief(p, brief)
        p["prefill"] = {k: v for k, v in prefill.items() if not catalog._empty(p["brief"].get(k))}
        p["updated_at"] = utcnow()
        save_project(p)
    return {**view(p, a), "autofill": {"filled": done, "images": found["images"], "note": found["note"]}}
