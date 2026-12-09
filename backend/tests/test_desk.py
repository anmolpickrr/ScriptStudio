"""Brief Desk: roles, brief validation, script options, client approval and production, end to end."""
import os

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


PG = os.environ.get("TEST_DATABASE_URL")
_pg = {}


@pytest.fixture(params=["local", "postgres"])
def c(request, tmp_path, monkeypatch):
    if request.param == "postgres":
        if not PG:
            pytest.skip("TEST_DATABASE_URL not set")
        st = _pg.get("s") or _pg.setdefault("s", store_mod.PostgresStore(PG))
        from app.desk.index import get_index
        with st.pool.connection() as conn:
            conn.execute("DELETE FROM sw_docs WHERE collection LIKE 'desk_%'")
        idx = get_index(st)
        idx._exec("DELETE FROM desk_orders"); idx._exec("DELETE FROM desk_events")
        monkeypatch.setattr(store_mod, "_store", st)
    else:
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


def test_full_workflow_and_role_isolation(c, monkeypatch):
    adm, kam = setup_people(c)
    # KAM can't do admin things
    assert call(c, "POST", "/users", kam, json={"name": "x", "email": "y@x.com", "role": "admin",
                                                 "password": "password3"}).status_code == 403
    assert call(c, "POST", "/team", kam, json={"name": "X", "skill": "Designer", "active": True}).status_code == 403

    client = ok(call(c, "POST", "/clients", kam, json={"name": "Dr. Veda", "contact_name": "Priya"}))
    other = ok(call(c, "POST", "/clients", kam, json={"name": "Other Brand"}))
    assert call(c, "POST", "/clients", kam, json={"name": "dr. veda"}).status_code == 409

    p = ok(call(c, "POST", "/projects", kam, json={"client_id": client["id"], "creative_type": "ai_ugc",
                                                    "tier": "director", "quantity": 2, "brief": {"product_name": "Roll-On"}}))
    assert p["status"] == "draft" and p["missing"]
    r = call(c, "POST", f"/projects/{p['id']}/submit", kam)
    assert r.status_code == 422 and "required fields" in r.text
    # conditional fields: model details are only required when a model is on screen
    brief = {**UGC_BRIEF, "model_needed": "No (product only)", "model_origin": "", "model_age": "", "voice": "Male"}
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
    sent = []
    monkeypatch.setattr("app.desk.routes._send_handoff", sent.append)
    p = ok(call(c, "POST", f"/projects/{p['id']}/slots/{s2['id']}/options/{p['slots'][1]['options'][0]['id']}/approve-internal", adm))
    # approval hands everything to the Tracker: brief, approved script, client, package
    assert sent and sent[-1]["event"] == "script.approved" and sent[-1]["script"]["hook"] and sent[-1]["brief"]["product_name"]
    monkeypatch.setenv("TRACKER_API_KEY", "tk")
    assert c.get("/api/desk/handoff", headers=H).status_code == 401
    pulled = c.get("/api/desk/handoff", headers={**H, "Authorization": "Bearer tk"}).json()
    assert any(x["deliverable_id"] == s2["id"] for x in pulled)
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


def test_smart_brief_duplicate_roles_invites_and_owner(c, monkeypatch):
    monkeypatch.setenv("DESK_OWNER_EMAIL", "owner@pickrr.com")
    owner = ok(call(c, "POST", "/auth/setup", json={"passcode": "letmein", "name": "Owner", "email": "owner@pickrr.com",
                                                     "password": "password123"}))
    ot = owner["token"]
    assert owner["user"]["owner"] and "people" in owner["user"]["perms"]
    # invite a second admin and a writer: no password, they pick their own from the link
    inv = ok(call(c, "POST", "/users", ot, json={"name": "Second", "email": "two@x.com", "role": "admin"}))
    assert inv["invited"] and inv["invite_key"]
    assert call(c, "POST", "/auth/login", json={"email": "two@x.com", "password": ""}).status_code == 401
    two = ok(call(c, "POST", "/auth/invite", json={"key": inv["invite_key"], "password": "password456"}))["token"]
    assert call(c, "POST", "/auth/invite", json={"key": inv["invite_key"], "password": "password456"}).status_code == 401
    w = ok(call(c, "POST", "/users", ot, json={"name": "Writer", "email": "w@x.com", "role": "writer"}))
    wt = ok(call(c, "POST", "/auth/invite", json={"key": w["invite_key"], "password": "password789"}))["token"]
    # another admin cannot demote or reset the main admin
    oid = owner["user"]["id"]
    assert call(c, "PUT", f"/users/{oid}", two, json={"name": "Owner", "email": "owner@pickrr.com", "role": "kam"}).status_code == 403
    assert call(c, "POST", f"/users/{oid}/invite", two).status_code == 403
    # smart brief: defaults, approver from client contact, specs from the package, voice from the model
    cl = ok(call(c, "POST", "/clients", ot, json={"name": "Health Store", "contact_name": "Priya"}))
    p = ok(call(c, "POST", "/projects", ot, json={"client_id": cl["id"], "creative_type": "ai_ugc", "tier": "quick"}))
    b = p["brief"]
    assert p["quantity"] == 1 and b["approver"] == "Priya" and b["file_format"] == "MP4" and b["duration_sec"] == 25
    assert b["media_source"] == "Use raw assets" and b["language"] == "Hinglish" and b["cta"] == "Shop now"
    p = ok(call(c, "PUT", f"/projects/{p['id']}", ot, json={"tier": "studio", "brief": {
        "model_needed": "Yes", "model_gender": "Male + Female", "media_source": "Use only website assets", "product_name": "Neem Oil"}}))
    keys = {m["key"] for m in p["missing"]}
    assert p["brief"]["duration_sec"] == 60 and p["brief"]["voice"] == "Male + Female"
    assert "product_media" not in keys and "voice" not in keys and p["title"] == "Health Store · Neem Oil"
    # a voice note answers the pronunciation field
    m = ok(call(c, "POST", "/media", ot, json={"data": "data:audio/webm;base64," + "A" * 40}))
    p = ok(call(c, "PUT", f"/projects/{p['id']}", ot, json={"brief": {"pronunciation_audio": m["id"]}}))
    assert "pronunciation" not in {x["key"] for x in p["missing"]}
    assert ok(call(c, "GET", f"/media/{m['id']}", wt))["data"].startswith("data:audio/")
    assert call(c, "POST", "/media", ot, json={"data": "data:text/html;base64,AAAAAAAAAAAAAAAAAAAA"}).status_code == 422
    # duplicate: three draft copies with the same brief
    copies = ok(call(c, "POST", f"/projects/{p['id']}/duplicate", ot, json={"copies": 3}))
    assert len(copies) == 3
    cp = ok(call(c, "GET", f"/projects/{copies[0]['id']}", ot))
    assert cp["status"] == "draft" and cp["brief"]["product_name"] == "Neem Oil" and cp["brief"]["pronunciation_audio"] == m["id"]
    # writers handle scripts but not briefs, clients or people
    assert call(c, "POST", "/projects", wt, json={"client_id": cl["id"], "creative_type": "static"}).status_code == 403
    assert call(c, "POST", "/clients", wt, json={"name": "Nope"}).status_code == 403
    assert call(c, "POST", f"/projects/{p['id']}/duplicate", wt, json={"copies": 1}).status_code == 403
    assert ok(call(c, "GET", "/me", wt))["perms"] == ["scripts"]


def test_orders_index_bulk_reports_and_platform_sync(c):
    t = ok(call(c, "POST", "/auth/setup", json={"passcode": "letmein", "name": "A", "email": "a@x.com", "password": "password123"}))["token"]
    cl = ok(call(c, "POST", "/clients", t, json={"name": "Brand One", "contact_name": "Priya"}))
    cl2 = ok(call(c, "POST", "/clients", t, json={"name": "Brand Two"}))
    # platform and format stay in step with the type and package
    p = ok(call(c, "POST", "/projects", t, json={"client_id": cl["id"], "creative_type": "ai_ugc", "tier": "quick"}))
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"brief": {"platforms": "YouTube", "sizes": "16:9 (Landscape)"}}))
    assert p["brief"]["platforms"] == "Meta (Instagram + Facebook)" and p["brief"]["sizes"] == "9:16 (Reel / Story)"  # YouTube needs the Studio Cut
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"tier": "studio", "brief": {"platforms": "YouTube"}}))
    assert p["brief"]["platforms"] == "YouTube" and p["brief"]["sizes"] == "16:9 (Landscape)"  # only one fits: picked
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"brief": {"platforms": "YouTube Shorts", "sizes": "16:9 (Landscape)"}}))
    assert p["brief"]["sizes"] == "9:16 (Reel / Story)"
    # brand colours: primary and secondary hex codes; an older plain list becomes the primary colours
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"brief": {"brand_colors": {"primary": ["#1b5e20", "nope", "#1B5E20"], "secondary": ["#abc"]}}}))
    assert p["brief"]["brand_colors"] == {"primary": ["#1B5E20"], "secondary": ["#ABC"]}
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"brief": {"brand_colors": "#1B5E20, #F5F0E6"}}))
    assert p["brief"]["brand_colors"] == {"primary": ["#1B5E20", "#F5F0E6"]}
    # the Custom package asks for the length; fixed packages set it
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"tier": "custom", "brief": {"duration_sec": None}}))
    assert p["tier"] == "custom" and "duration_sec" in {m["key"] for m in p["missing"]}
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"brief": {"duration_sec": 40}}))
    assert p["brief"]["duration_sec"] == 40 and "duration_sec" not in {m["key"] for m in p["missing"]}
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"tier": "story", "brief": {"duration_sec": 99}}))
    assert p["brief"]["duration_sec"] == 35 and "duration_sec" not in {m["key"] for m in p["missing"]}
    # subtitle language is asked only when subtitles are on, and "Other" asks which
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"brief": {"subtitles": False}}))
    assert "subtitle_language" not in {m["key"] for m in p["missing"]}
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"brief": {"subtitles": True, "subtitle_language": "Other"}}))
    assert "subtitle_language_other" in {m["key"] for m in p["missing"]}
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"brief": {"subtitle_language": "English"}}))
    assert not {"subtitle_language", "subtitle_language_other"} & {m["key"] for m in p["missing"]}
    # Custom size is offered for every platform, kept when chosen, and then asks for the size
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"brief": {"sizes": "Custom size"}}))
    assert p["brief"]["sizes"] == "Custom size" and "custom_size" in {m["key"] for m in p["missing"]}
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"brief": {"custom_size": "1080 x 1350 px"}}))
    assert "custom_size" not in {m["key"] for m in p["missing"]} and p["brief"]["custom_size"] == "1080 x 1350 px"
    p = ok(call(c, "PUT", f"/projects/{p['id']}", t, json={"brief": {"platforms": "YouTube", "sizes": "Custom size"}}))
    assert p["brief"]["sizes"] == "Custom size"
    ids = [p["id"]] + [ok(call(c, "POST", "/projects", t, json={"client_id": cl2["id"], "creative_type": "static",
                                                                  "brief": {"product_name": f"Mug {i}"}}))["id"] for i in range(4)]
    # paged, searched, counted in the index
    r = ok(call(c, "GET", "/orders?size=2&page=2", t))
    assert r["total"] == 5 and len(r["items"]) == 2 and r["counts"]["draft"] == 5
    assert ok(call(c, "GET", "/orders?q=mug 3", t))["total"] == 1
    assert ok(call(c, "GET", "/orders?q=brand two", t))["total"] == 4
    assert ok(call(c, "GET", f"/orders?client={cl['id']}", t))["total"] == 1
    # bulk: due date on three, duplicate one, delete two; each order reported
    b = ok(call(c, "POST", "/orders/bulk", t, json={"ids": ids[1:4], "action": "set_due", "value": "2026-12-31"}))
    assert len(b["done"]) == 3 and ok(call(c, "GET", "/orders?due=none", t))["total"] == 2
    b = ok(call(c, "POST", "/orders/bulk", t, json={"ids": ids[:2], "action": "submit"}))
    assert len(b["skipped"]) == 2 and "required" in b["skipped"][0]["reason"]
    ok(call(c, "POST", "/orders/bulk", t, json={"ids": [ids[4]], "action": "duplicate"}))
    ok(call(c, "POST", "/orders/bulk", t, json={"ids": ids[3:5], "action": "delete"}))
    assert ok(call(c, "GET", "/orders", t))["total"] == 4
    # renaming a client updates the list and search
    ok(call(c, "PUT", f"/clients/{cl2['id']}", t, json={"name": "Brand Renamed"}))
    assert ok(call(c, "GET", "/orders?q=renamed", t))["total"] == 3
    # activity feed and reports come from the same data
    acts = ok(call(c, "GET", "/activity?limit=100", t))
    assert any("set the delivery date" in x["text"] for x in acts)
    rep = ok(call(c, "GET", "/reports?days=30", t))
    assert sum(x["n"] for x in rep["per_day"]["requested"]) == 4 and rep["stages"]["draft"] == 4
    csv = call(c, "GET", "/orders.csv", t)
    assert csv.status_code == 200 and csv.text.count("\n") == 5
    # the index can be rebuilt from the documents at any time
    assert ok(call(c, "POST", "/admin/reindex", t))["orders"] >= 6
