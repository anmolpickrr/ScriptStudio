"""Brief Desk: roles, brief validation, script options, client approval and production, end to end."""
import pytest
from fastapi.testclient import TestClient

from app import store as store_mod
from app.config import settings
from app.main import app

H = {"X-Requested-With": "scriptwright"}

UGC_BRIEF = {
    "product_name": "Deep Sleep Roll-On", "product_links": ["https://drveda.in/products/sleep-roll-on"],
    "objective": "Sales / conversions", "logo": "https://drive.google.com/logo", "product_media": "https://drive.google.com/x",
    "image_source": "Website images", "primary_audience": "Women 25-35, metros, poor sleep",
    "platforms": ["Meta (Instagram + Facebook)"], "duration_sec": 20, "file_format": "MP4",
    "vo_style": "Model lip-sync (talks to camera)", "language": "Hinglish", "pronunciation": "Doc-tor Vay-da",
    "subtitles": False, "model_needed": "Yes", "model_origin": "Indian", "model_gender": "Female", "model_age": "25-30",
    "key_highlights": "Ayurvedic\nNon-sticky", "cta": "Order now", "references": ["https://in.pinterest.com/pin/1/"],
    "approver": "Priya, WhatsApp",
}


@pytest.fixture
def c(tmp_path, monkeypatch):
    monkeypatch.setattr(store_mod, "_store", store_mod.LocalStore(tmp_path))
    monkeypatch.setattr(settings, "admin_passcode", "letmein")
    return TestClient(app)


def call(c, method, path, token=None, **kw):
    headers = {**H, **({"X-Desk-Token": token} if token else {})}
    return c.request(method, "/api/desk" + path, headers=headers, **kw)


def ok(r):
    assert r.status_code == 200, r.text
    return r.json()


def setup_people(c):
    assert ok(call(c, "GET", "/auth/state"))["needs_setup"] is True
    assert call(c, "POST", "/auth/setup", json={"passcode": "nope", "name": "A", "email": "a@x.com",
                                                 "password": "password1"}).status_code == 403
    adm = ok(call(c, "POST", "/auth/setup", json={"passcode": "letmein", "name": "Anmol", "email": "a@x.com",
                                                   "password": "password1"}))["token"]
    ok(call(c, "POST", "/users", adm, json={"name": "Kiran", "email": "k@x.com", "role": "kam", "password": "password2"}))
    kam = ok(call(c, "POST", "/auth/login", json={"email": "K@x.com", "password": "password2"}))["token"]
    assert call(c, "POST", "/auth/login", json={"email": "k@x.com", "password": "wrong"}).status_code == 401
    return adm, kam


def test_requires_sign_in_and_csrf(c):
    assert c.get("/api/desk/projects").status_code == 401
    assert c.post("/api/desk/auth/login", json={"email": "a", "password": "b"}).status_code == 403  # CSRF header
    assert ok(call(c, "GET", "/catalog"))["types"][0]["fields"]


def test_full_workflow_and_role_isolation(c):
    adm, kam = setup_people(c)
    # KAM can't do admin things
    assert call(c, "POST", "/users", kam, json={"name": "x", "email": "y@x.com", "role": "admin",
                                                 "password": "password3"}).status_code == 403
    assert call(c, "GET", "/team", kam).status_code == 403

    client = ok(call(c, "POST", "/clients", kam, json={"name": "Dr. Veda", "contact_name": "Priya"}))
    other = ok(call(c, "POST", "/clients", kam, json={"name": "Other Brand"}))
    assert call(c, "POST", "/clients", kam, json={"name": "dr. veda"}).status_code == 409

    p = ok(call(c, "POST", "/projects", kam, json={"client_id": client["id"], "creative_type": "ai_ugc",
                                                    "tier": "director", "quantity": 2, "brief": {"product_name": "Roll-On"}}))
    assert p["status"] == "draft" and p["missing"]
    r = call(c, "POST", f"/projects/{p['id']}/submit", kam)
    assert r.status_code == 422 and "required fields" in r.text
    # conditional fields: model details are only required when a model is on screen
    brief = {**UGC_BRIEF, "model_needed": "No (product only)", "model_origin": "", "model_age": ""}
    p = ok(call(c, "PUT", f"/projects/{p['id']}", kam, json={"brief": brief}))
    assert p["missing"] == [], p["missing"]
    p = ok(call(c, "POST", f"/projects/{p['id']}/submit", kam))
    assert p["status"] == "active" and len(p["slots"]) == 2
    s1, s2 = p["slots"]

    # client link: only their own, non-draft projects
    key = ok(call(c, "POST", f"/clients/{client['id']}/link", kam))["key"]
    cl = ok(call(c, "POST", "/auth/client-link", json={"key": key}))["token"]
    okey = ok(call(c, "POST", f"/clients/{other['id']}/link", adm))["key"]
    ocl = ok(call(c, "POST", "/auth/client-link", json={"key": okey}))["token"]
    assert [x["id"] for x in ok(call(c, "GET", "/projects", cl))] == [p["id"]]
    assert ok(call(c, "GET", "/projects", ocl)) == []
    assert call(c, "GET", f"/projects/{p['id']}", ocl).status_code == 404
    assert call(c, "POST", "/clients", cl, json={"name": "Hack"}).status_code == 403

    # scripting: KAM can't write scripts; drafts are invisible to the client
    body = {"title": "Phone active, neend off", "hook": "Raat ko neend se zyada...", "notes_internal": "secret",
            "scenes": [{"label": "Hook", "visual": "Close-up", "vo": "Raat ko..."}]}
    assert call(c, "POST", f"/projects/{p['id']}/slots/{s1['id']}/options", kam, json=body).status_code == 403
    p = ok(call(c, "POST", f"/projects/{p['id']}/slots/{s1['id']}/options", adm, json=body))
    p = ok(call(c, "POST", f"/projects/{p['id']}/slots/{s1['id']}/options", adm, json={**body, "title": "B"}))
    oa, ob = p["slots"][0]["options"]
    assert ok(call(c, "GET", f"/projects/{p['id']}", cl))["slots"][0]["options"] == []
    p = ok(call(c, "POST", f"/projects/{p['id']}/slots/{s1['id']}/options/{oa['id']}/copy", adm,
                json={"slot_ids": [s2["id"]]}))
    assert len(p["slots"][1]["options"]) == 1
    p = ok(call(c, "POST", f"/projects/{p['id']}/share", adm, json={"slot_ids": [s1["id"]], "message": "Two takes"}))
    assert p["slots"][0]["status"] == "client_review"

    seen = ok(call(c, "GET", f"/projects/{p['id']}", cl))
    opts = seen["slots"][0]["options"]
    assert len(opts) == 2 and "notes_internal" not in opts[0] and "history" not in opts[0]
    assert seen["slots"][1]["options"] == []  # copied draft not shared yet

    # client asks for changes → new version → client approves
    assert call(c, "POST", f"/projects/{p['id']}/slots/{s1['id']}/feedback", cl,
                json={"option_id": oa["id"], "kind": "changes"}).status_code == 422
    p = ok(call(c, "POST", f"/projects/{p['id']}/slots/{s1['id']}/feedback", cl,
                json={"option_id": oa["id"], "kind": "changes", "text": "Shorter hook"}))
    assert p["slots"][0]["status"] == "changes_requested"
    assert call(c, "POST", f"/projects/{p['id']}/slots/{s1['id']}/feedback", kam,
                json={"option_id": oa["id"], "kind": "approve"}).status_code == 403
    p = ok(call(c, "PUT", f"/projects/{p['id']}/slots/{s1['id']}/options/{oa['id']}", adm,
                json={**body, "hook": "Phone active, neend off!"}))
    o = p["slots"][0]["options"][0]
    assert o["version"] == 2 and o["status"] == "draft" and len(o["history"]) == 1
    p = ok(call(c, "POST", f"/projects/{p['id']}/share", adm, json={"slot_ids": [s1["id"]]}))
    p = ok(call(c, "POST", f"/projects/{p['id']}/slots/{s1['id']}/feedback", cl,
                json={"option_id": oa["id"], "kind": "approve", "text": "Love it"}))
    s = p["slots"][0]
    assert s["status"] == "approved" and s["production"]["status"] == "ready"
    assert [x["status"] for x in s["options"]] == ["approved", "not_selected"]

    # production: only approved slots, admin only, delivery needs a link
    t = ok(call(c, "POST", "/team", adm, json={"name": "Rhea", "skill": "Editor"}))
    assert call(c, "PUT", f"/projects/{p['id']}/slots/{s2['id']}/production", adm,
                json={"status": "assigned"}).status_code == 409
    assert call(c, "PUT", f"/projects/{p['id']}/slots/{s1['id']}/production", kam,
                json={"status": "assigned"}).status_code == 403
    p = ok(call(c, "PUT", f"/projects/{p['id']}/slots/{s1['id']}/production", adm,
                json={"status": "ready", "assignees": [t["id"]], "due": "2026-12-20"}))
    assert p["slots"][0]["production"]["status"] == "assigned"
    assert call(c, "PUT", f"/projects/{p['id']}/slots/{s1['id']}/production", adm,
                json={"status": "delivered", "assignees": [t["id"]]}).status_code == 422
    p = ok(call(c, "PUT", f"/projects/{p['id']}/slots/{s1['id']}/production", adm,
                json={"status": "delivered", "assignees": [t["id"]], "due": "2026-12-20", "delivery_link": "https://drive.google.com/d"}))
    assert p["status"] == "active"  # slot 2 still open
    seen = ok(call(c, "GET", f"/projects/{p['id']}", cl))
    assert seen["slots"][0]["production"] == {"status": "delivered", "due": "2026-12-20",
                                              "delivery_link": "https://drive.google.com/d"}
    assert all(a["client"] for a in seen["activity"]) and "kam_name" not in seen

    # quick-cut style internal approval finishes the project
    p = ok(call(c, "POST", f"/projects/{p['id']}/slots/{s2['id']}/options/{p['slots'][1]['options'][0]['id']}/approve-internal", adm))
    p = ok(call(c, "PUT", f"/projects/{p['id']}/slots/{s2['id']}/production", adm,
                json={"status": "delivered", "delivery_link": "https://drive.google.com/e"}))
    assert p["status"] == "delivered"

    # a new link revokes the old one
    ok(call(c, "POST", f"/clients/{client['id']}/link", adm))
    assert call(c, "GET", "/projects", cl).status_code == 401


def test_request_info_and_resubmit(c):
    adm, kam = setup_people(c)
    client = ok(call(c, "POST", "/clients", kam, json={"name": "Brand"}))
    p = ok(call(c, "POST", "/projects", kam, json={"client_id": client["id"], "creative_type": "static", "quantity": 3,
                                                    "brief": {**UGC_BRIEF}}))
    assert p["brief"]["sizes"] and "vo_style" not in p["brief"]  # defaults applied, other types' fields dropped
    p = ok(call(c, "POST", f"/projects/{p['id']}/submit", kam))
    assert call(c, "POST", f"/projects/{p['id']}/request-info", kam, json={"note": "x"}).status_code == 403
    p = ok(call(c, "POST", f"/projects/{p['id']}/request-info", adm, json={"note": "Need raw images"}))
    assert p["status"] == "needs_info" and p["info_request"] == "Need raw images"
    p = ok(call(c, "POST", f"/projects/{p['id']}/submit", kam))
    assert p["status"] == "active" and len(p["slots"]) == 3
    assert call(c, "DELETE", f"/projects/{p['id']}", kam).status_code == 403
    assert ok(call(c, "DELETE", f"/projects/{p['id']}", adm))["ok"]
    assert ok(call(c, "GET", "/projects", adm)) == []


def test_password_change_signs_out(c):
    adm, kam = setup_people(c)
    kam_id = ok(call(c, "GET", "/me", kam))["id"]
    ok(call(c, "PUT", f"/users/{kam_id}", adm, json={"name": "Kiran", "email": "k@x.com", "role": "kam",
                                                      "password": "newpassword"}))
    assert call(c, "GET", "/me", kam).status_code == 401
    ok(call(c, "PUT", f"/users/{kam_id}", adm, json={"name": "Kiran", "email": "k@x.com", "role": "kam", "active": False}))
    assert call(c, "POST", "/auth/login", json={"email": "k@x.com", "password": "newpassword"}).status_code == 401


def test_passcode_recovers_admin_access(c):
    adm, kam = setup_people(c)
    # spaces around the passcode are ignored; an existing email gets a password reset instead of a "taken" error
    r = call(c, "POST", "/auth/setup", json={"passcode": " letmein ", "email": "A@x.com", "password": "brandnew1"})
    assert ok(r)["user"]["role"] == "admin"
    assert call(c, "GET", "/me", adm).status_code == 401  # old session ends with the reset
    assert ok(call(c, "POST", "/auth/login", json={"email": "a@x.com", "password": "brandnew1"}))
    # passcode also restores a KAM to admin; a new email needs a name
    assert ok(call(c, "POST", "/auth/setup", json={"passcode": "letmein", "email": "k@x.com", "password": "password9"}))["user"]["role"] == "admin"
    assert call(c, "POST", "/auth/setup", json={"passcode": "letmein", "email": "n@x.com", "password": "password9"}).status_code == 422
    assert call(c, "POST", "/auth/setup", json={"passcode": "wrong", "email": "a@x.com", "password": "password9"}).status_code == 403
