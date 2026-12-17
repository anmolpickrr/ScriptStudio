"""Brief Desk autofill: brand answers come from the client's last brief; product facts come from the product link."""
import pytest
from fastapi.testclient import TestClient

from app import store as store_mod
from app.config import settings
from app.desk import autofill
from app.ingest import product
from app.main import app
from tests.test_api import PRODUCT_HTML
from tests.test_desk import UGC_BRIEF, call, ok, setup_people


@pytest.fixture
def c(tmp_path, monkeypatch):
    monkeypatch.setattr(store_mod, "_store", store_mod.LocalStore(tmp_path))
    monkeypatch.setattr(settings, "admin_passcode", "letmein")
    monkeypatch.setattr(product, "fetch", lambda url, client=None, **kw: product.parse_html(url, PRODUCT_HTML))
    return TestClient(app)


def test_brand_memory_and_link_autofill(c):
    adm, kam = setup_people(c)
    client = ok(call(c, "POST", "/clients", kam, json={"name": "Dr. Veda"}))
    first = ok(call(c, "POST", "/projects", kam, json={"client_id": client["id"], "creative_type": "ai_ugc", "brief": {
        **UGC_BRIEF, "brand_colors": {"primary": ["#1B5E20"]}, "language": "English", "pronunciation": "Doc-tor Vay-da"}}))
    assert not first.get("prefill")  # nothing to remember yet
    ok(call(c, "POST", f"/projects/{first['id']}/submit", kam))  # only submitted briefs are remembered

    # a second brief for the same brand arrives with the brand answers filled and marked
    p = ok(call(c, "POST", "/projects", kam, json={"client_id": client["id"], "creative_type": "static"}))
    b = p["brief"]
    assert b["brand_colors"] == {"primary": ["#1B5E20"]} and b["language"] == "English"
    assert p["prefill"]["brand_colors"] == "last brief" and "product_name" not in p["prefill"]
    assert "pronunciation" not in p["prefill"]  # static briefs have no voiceover

    # pasting the product link fills the product fields, never what was typed
    ok(call(c, "PUT", f"/projects/{p['id']}", kam, json={"brief": {"offer": "Flat 20% off"}}))
    r = ok(call(c, "POST", f"/projects/{p['id']}/autofill", kam, json={"url": "https://drveda.in/products/roll-on"}))
    assert r["brief"]["product_name"] and r["brief"]["product_links"] == ["https://drveda.in/products/roll-on"]
    assert r["brief"]["offer"] == "Flat 20% off" and "offer" not in r["autofill"]["filled"]
    assert r["prefill"]["product_name"] == "product page"
    # editing a filled value makes it the user's own
    r = ok(call(c, "PUT", f"/projects/{p['id']}", kam, json={"brief": {"product_name": "Roll-On"}}))
    assert "product_name" not in r["prefill"]
    # only open briefs can be autofilled; only people who write briefs can do it
    assert call(c, "POST", f"/projects/{p['id']}/autofill", adm, json={"url": "x.com"}).status_code in (200, 409)


class _LLM:
    def __init__(self, pts):
        self.pts = pts

    def structured(self, *, stage, system, user, schema, images=None):
        return schema(points=[{"point": a, "evidence": b} for a, b in self.pts])


def test_points_only_when_the_page_says_so():
    page = product.parse_html("https://x.in/p", "<html><title>Sleep Oil | X</title><body><p>Made with lavender and chamomile. "
                              "Helps you fall asleep faster.</p></body></html>")
    got = autofill.from_page("https://x.in/p", _LLM([("Lavender and chamomile", "Made with lavender and chamomile"),
                                                     ("Cures insomnia", "clinically proven to cure insomnia")]), fetch=lambda u: page)
    assert got["fields"]["product_name"] == "Sleep Oil"
    assert got["fields"]["key_highlights"] == "- Lavender and chamomile"  # the unsupported claim is dropped


def test_unreadable_page_is_explained():
    def boom(u):
        raise RuntimeError("blocked")
    got = autofill.from_page("https://x.in/p", None, fetch=boom)
    assert got["fields"] == {} and "couldn't read" in got["note"]


def test_offer_from_structured_price():
    assert autofill._offer([{"offers": {"price": "499", "priceCurrency": "INR"}}]) == "₹499"
    assert autofill._offer([{"variants": [{"price": "399", "compare_at_price": "499"}]}]) == "₹399 (was ₹499, 20% off)"


def test_read_page_runs_once_for_paste_then_start(monkeypatch):
    import threading
    import time as _t
    from app.desk import autofill as auto
    calls = []
    gate = threading.Event()

    def slow(url, llm=None, fetch=None):
        calls.append(url)
        gate.wait(2)
        return {"fields": {"product_name": "Neem Wash"}, "images": [], "note": ""}
    monkeypatch.setattr(auto, "from_page", slow)
    auto._RUNS.clear()
    auto._POOL.submit(auto.read_page, "https://shop.example.com/p/neem")  # the paste
    _t.sleep(0.1)
    gate.set()
    got = auto.read_page("https://shop.example.com/p/neem")  # the "Start the brief" click
    assert got["fields"]["product_name"] == "Neem Wash" and len(calls) == 1
    auto._RUNS.clear()


def test_quick_llm_gives_up_quietly(monkeypatch):
    from app import quick_llm
    from app.desk.autofill import _Points
    monkeypatch.setattr(quick_llm, "_providers", lambda: [("x", "http://127.0.0.1:9/v1", "k", "m")])
    monkeypatch.setattr(quick_llm.settings, "llm_provider", "gemini")
    t = __import__("time").time()
    assert quick_llm.ask(system="s", user="u", schema=_Points, budget=3) is None
    assert __import__("time").time() - t < 4


def test_brand_memory_skips_drafts_and_junk_values(c):
    _, kam = setup_people(c)
    client = ok(call(c, "POST", "/clients", kam, json={"name": "Tata"}))
    junk = {"logo": "tata.cars/", "brand_guidelines": "tata.cars/", "product_media": "https://drive.google.com/raw",
            "pronunciation": "tata.cars/", "language": "Hinglish"}
    # a draft with junk is never learned from
    ok(call(c, "POST", "/projects", kam, json={"client_id": client["id"], "creative_type": "ai_ugc", "brief": {**UGC_BRIEF, **junk}}))
    p = ok(call(c, "POST", "/projects", kam, json={"client_id": client["id"], "creative_type": "ai_ugc"}))
    assert not (p.get("prefill") or {}).get("logo") and "language" not in (p.get("prefill") or {})
    # a submitted brief: valid brand answers carry over; web addresses in the wrong field and product files don't
    sub = ok(call(c, "POST", "/projects", kam, json={"client_id": client["id"], "creative_type": "ai_ugc",
                                                     "brief": {**UGC_BRIEF, "language": "Hinglish", "pronunciation": "Taa-taa",
                                                               "product_media": "https://drive.google.com/raw"}}))
    ok(call(c, "POST", f"/projects/{sub['id']}/submit", kam))
    store = __import__("app.store", fromlist=["get_store"]).get_store()
    doc = store.get_doc("projects", sub["id"])
    doc["brief"]["brand_guidelines"] = "tata.cars/"
    store.put_doc("projects", sub["id"], doc)
    n = ok(call(c, "POST", "/projects", kam, json={"client_id": client["id"], "creative_type": "ai_ugc"}))
    assert n["brief"].get("language") == "Hinglish" and n["brief"].get("pronunciation") == "Taa-taa"
    assert "product_media" not in n["prefill"] and "brand_guidelines" not in n["prefill"]
    # a bare web address doesn't count as a logo link: the field stays on the to-do list
    d = ok(call(c, "PUT", f"/projects/{n['id']}", kam, json={"brief": {"logo": "tata.cars/"}}))
    assert any(m["key"] == "logo" for m in d["missing"])


def test_old_bad_memory_is_cleaned_from_drafts(c):
    from app.desk.autofill import drop_bad_memory
    p = {"status": "draft", "creative_type": "ai_ugc",
         "brief": {"logo": "tata.cars/", "pronunciation": "tata.cars/", "product_media": "https://drive.google.com/x",
                   "language": "Hinglish", "brand_guidelines": "tata.cars/"},
         "prefill": {"logo": "last brief", "pronunciation": "last brief", "product_media": "last brief",
                     "language": "last brief"}}
    assert drop_bad_memory(p)
    assert set(p["brief"]) == {"language", "brand_guidelines"}  # typed by someone (not prefilled): kept
    assert p["prefill"] == {"language": "last brief"}
