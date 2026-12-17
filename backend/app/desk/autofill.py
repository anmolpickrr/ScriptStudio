"""Fill a brief for the user, accurately, so they only answer what only they know.

Two sources, both marked on the project (p["prefill"] = {field: source}) so the form can say where a value came
from and the user can review it:

- "last brief": brand-level answers copied from the client's most recent other brief (logo, colours, guidelines,
  pronunciation, approver, rules, language, formats...). Only fields the new creative type has are copied.
- "product page": facts read from the product link. Name and price come from the page's structured data; selling
  points are drafted by the AI from the page text and each one is kept only if its supporting quote is found
  word-for-word on the page. Nothing already typed is ever overwritten.
"""
from __future__ import annotations

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
import re
from typing import Optional

from pydantic import BaseModel, Field

from . import catalog

log = logging.getLogger(__name__)

# answers that belong to the brand, not to one creative
BRAND_KEYS = ["logo", "brand_guidelines", "brand_colors", "media_source", "pronunciation",
              "language", "language_other", "platforms", "sizes", "custom_size", "file_format", "subtitles",
              "subtitle_language", "subtitle_language_other", "vo_style", "voice", "creative_style",
              "creative_style_other", "cta", "cta_other", "mandatory_text", "design_style", "rules", "approver"]


def _empty(v) -> bool:
    return catalog._empty(v)


def brand_memory(store, index, p: dict) -> dict:
    """Brand answers from the client's latest SUBMITTED brief, for fields the new brief has.
    Drafts are never learned from (they hold half-typed and test values), product-specific answers
    (raw product images) aren't carried over, and every value must be valid for its field."""
    fields = {f["key"]: f for f in catalog.type_fields(p["creative_type"])}
    for row in index.rows({"client_id": p["client_id"]}, limit=12):
        if row["id"] == p["id"]:
            continue
        prev = store.get_doc("projects", row["id"]) or {}
        if prev.get("status") in (None, "draft", "needs_info"):
            continue
        b = prev.get("brief") or {}
        got = {k: b[k] for k in BRAND_KEYS if k in fields and catalog.valid_value(fields[k], b.get(k))}
        if got:
            return got
    return {}


class _Point(BaseModel):
    point: str = Field(description="One selling point in 3-10 plain words")
    evidence: str = Field(description="The exact words from the page text that state it, copied character for character")


class _Points(BaseModel):
    points: list[_Point] = []


SYSTEM = ("You list a product's selling points for an ad brief. Use ONLY what the page text states. For each point "
          "copy the exact supporting words from the page into 'evidence'. No invented claims, no medical promises "
          "that the page does not make. 3 to 5 points, most persuasive first.")


def _offer(structured: list[dict]) -> str:
    for node in structured:
        offers = node.get("offers") or node.get("variants") or []
        offers = offers if isinstance(offers, list) else [offers]
        for o in offers:
            if not isinstance(o, dict):
                continue
            price = o.get("price") or o.get("lowPrice")
            was = o.get("compare_at_price")
            cur = o.get("priceCurrency") or "INR"
            if price:
                sym = "₹" if cur in ("INR", "") else f"{cur} "
                fmt = lambda x: f"{sym}{float(x):,.0f}" if re.fullmatch(r"[\d.]+", str(x)) else str(x)  # noqa: E731
                try:
                    if was and float(was) > float(price):
                        off = round(100 * (1 - float(price) / float(was)))
                        return f"{fmt(price)} (was {fmt(was)}, {off}% off)"
                    return fmt(price)
                except ValueError:
                    return str(price)
    return ""


def _name(page) -> str:
    for node in page.structured:
        if node.get("name") or node.get("title"):
            return str(node.get("name") or node.get("title")).strip()[:120]
    t = page.meta.get("og:title") or page.title
    return re.split(r"\s+[|–—-]\s+", t)[0].strip()[:120] if t else ""


_RUNS: dict = {}  # normalised url -> (started_at, Future); shared by /peek and /autofill
_RUNS_LOCK = threading.Lock()
_POOL = ThreadPoolExecutor(max_workers=4, thread_name_prefix="autofill")
KEEP_SEC = 900


def read_page(url: str) -> dict:
    """from_page, started at most once per link every 15 minutes. A second caller (the "Start the brief"
    click after the link was pasted) waits for the run already going instead of starting over."""
    from ..ingest import product
    try:
        key = product.normalise_url(url)
    except Exception:  # noqa: BLE001
        key = url
    with _RUNS_LOCK:
        now = time.time()
        for k in [k for k, (t, _) in _RUNS.items() if now - t > KEEP_SEC]:
            _RUNS.pop(k, None)
        run = _RUNS.get(key)
        if run is None or (run[1].done() and not run[1].result().get("fields")):
            run = (now, _POOL.submit(from_page, url))
            _RUNS[key] = run
    return run[1].result()


def _points(name: str, text: str, llm=None):
    user = f"Product: {name}\n\nPage text:\n{text[:12000]}"
    if llm is not None:  # tests pass a fake
        return llm.structured(stage="brief_points", system=SYSTEM, user=user, schema=_Points)
    from .. import quick_llm
    return quick_llm.ask(system=SYSTEM, user=user, schema=_Points)


def from_page(url: str, llm=None, fetch=None) -> dict:
    """Read the product page. Returns {"fields": {...}, "images": [...], "note": str}.
    Page facts (name, price, images) come straight from the page; the AI only adds selling points,
    within a few seconds, and each must quote the page word for word."""
    from ..ingest import product
    fetch = fetch or (lambda u: product.fetch(u, quick=True))
    t0 = time.time()
    try:
        page = fetch(url)
    except Exception as e:  # noqa: BLE001 - shown to the user; they can fill in by hand
        return {"fields": {}, "images": [], "note": f"We couldn't read that page ({product._why(e)}). Fill in the product details below."}
    fields: dict = {}
    name = _name(page)
    if name:
        fields["product_name"] = name
    offer = _offer(page.structured)
    if offer:
        fields["offer"] = offer
    text = product.corpus(page) if hasattr(product, "corpus") else page.text
    t1 = time.time()
    if text.strip():
        try:
            got = _points(name, text, llm)
            pts = [x.point.strip().rstrip(".") for x in (got.points if got else [])
                   if x.point.strip() and product.quote_in_source(x.evidence, text)][:5]
            if pts:
                fields["key_highlights"] = "\n".join(f"- {x}" for x in pts)
        except Exception as e:  # noqa: BLE001 - the points are a bonus
            log.info("selling points skipped: %s", e)
    log.info("autofill %s: page %.1fs, points %.1fs, %d fields", url[:80], t1 - t0, time.time() - t1, len(fields))
    return {"fields": fields, "images": page.image_urls[:6],
            "note": "" if fields else "We read the page but found no product details. Fill them in below."}


def merge(brief: dict, found: dict, source: str, prefill: dict, keys: Optional[set] = None) -> list[str]:
    """Put found values into empty fields only. Returns the keys filled."""
    done = []
    for k, v in found.items():
        if (keys is None or k in keys) and _empty(brief.get(k)) and not _empty(v):
            brief[k] = v
            prefill[k] = source
            done.append(k)
    return done


def drop_bad_memory(p: dict) -> bool:
    """Remove values brand memory copied into a draft before the checks above existed (e.g. a web address
    in the logo or pronunciation field). Only touches fields still exactly as copied ("last brief")."""
    if p.get("status") not in ("draft", "needs_info"):
        return False
    fields = {f["key"]: f for f in catalog.type_fields(p["creative_type"])}
    pre, brief, changed = dict(p.get("prefill") or {}), dict(p.get("brief") or {}), False
    for k, src in list(pre.items()):
        if src != "last brief" or k not in fields:
            continue
        if k == "product_media" or not catalog.valid_value(fields[k], brief.get(k)):
            brief.pop(k, None)
            pre.pop(k, None)
            changed = True
    if changed:
        p["brief"], p["prefill"] = brief, pre
    return changed
