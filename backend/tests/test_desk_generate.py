"""Brief Desk Generate Script: a submitted brief runs ScriptStudio's writer and the scripts arrive as draft options."""
import pytest
from fastapi.testclient import TestClient

from app import store as store_mod, worker
from app.config import settings
from app.ingest import product
from app.main import app
from tests.test_api import PRODUCT_HTML, FakeLLM, handlers
from tests.test_desk import UGC_BRIEF, call, ok, setup_people


@pytest.fixture
def c(tmp_path, monkeypatch):
    monkeypatch.setattr(store_mod, "_store", store_mod.LocalStore(tmp_path))
    monkeypatch.setattr(settings, "admin_passcode", "letmein")
    monkeypatch.setattr(settings, "fast_pipeline", False)
    monkeypatch.setattr(product, "fetch", lambda url, client=None, **kw: product.parse_html(url, PRODUCT_HTML))
    queued = []
    monkeypatch.setattr(worker, "dispatch", lambda task: queued.append(task))
    monkeypatch.setattr(worker, "get_llm", lambda: FakeLLM(handlers()))
    cl = TestClient(app)
    cl.queued = queued
    return cl


def test_generate_script_flow(c):
    adm, kam = setup_people(c)
    client = ok(call(c, "POST", "/clients", kam, json={"name": "Dr. Veda"}))
    brief = {**UGC_BRIEF, "model_needed": "No (product only)", "model_origin": "", "model_age": "", "voice": "Male",
             "brand_colors": {"primary": ["#1B5E20"]}}
    p = ok(call(c, "POST", "/projects", kam, json={"client_id": client["id"], "creative_type": "ai_ugc", "tier": "director",
                                                    "quantity": 2, "brief": brief}))
    # not before the brief is submitted, and not by the account manager
    assert call(c, "POST", f"/projects/{p['id']}/generate", adm, json={}).status_code == 409
    p = ok(call(c, "POST", f"/projects/{p['id']}/submit", kam))
    assert call(c, "POST", f"/projects/{p['id']}/generate", kam, json={}).status_code == 403

    r = ok(call(c, "POST", f"/projects/{p['id']}/generate", adm, json={}))
    g = r["generation"]
    assert g["total"] == 4 and g["running"] and len(c.queued) == 4  # two options for each of the two deliverables
    job = store_mod.get_store().get_job(c.queued[0].job_id)
    assert "Deep Sleep Roll-On" in job.inputs.client_brief and "#1B5E20" in job.inputs.client_brief
    assert job.inputs.product_url == UGC_BRIEF["product_links"][0] and job.inputs.duration_sec == 50
    # asking again while it runs does nothing new
    assert call(c, "POST", f"/projects/{p['id']}/generate", adm, json={}).status_code == 409

    for t in c.queued:  # the worker finishes the runs
        worker.execute(t)
    st = ok(call(c, "GET", f"/projects/{p['id']}/generation", adm))
    assert st["generation"]["done"] == 4 and not st["generation"]["running"]
    pp = st["project"]
    for s in pp["slots"]:
        assert [o["label"] for o in s["options"]] == ["Option A", "Option B"]
        o = s["options"][0]
        assert o["status"] == "draft" and o["scenes"] and o["title"] and o["generated"]
    # collected once: reading again adds nothing
    pp = ok(call(c, "GET", f"/projects/{p['id']}", adm))
    assert all(len(s["options"]) == 2 for s in pp["slots"])
    # drafts stay hidden from the client until shared; the run details never reach the client
    key = ok(call(c, "POST", f"/clients/{client['id']}/link", kam))["key"]
    ctok = ok(call(c, "POST", "/auth/client-link", json={"key": key}))["token"]
    cp = ok(call(c, "GET", f"/projects/{p['id']}", ctok))
    assert all(not s["options"] and "gen" not in s for s in cp["slots"]) and "generation" not in cp
    # the normal flow continues: share, approve, production
    s1 = pp["slots"][0]
    pp = ok(call(c, "POST", f"/projects/{p['id']}/share", adm, json={"slot_ids": [s1["id"]]}))
    assert any(s["status"] == "client_review" for s in pp["slots"])
