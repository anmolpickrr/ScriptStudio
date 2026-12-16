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
import re
from typing import Optional

from pydantic import BaseModel, Field

from . import catalog

log = logging.getLogger(__name__)

# answers that belong to the brand, not to one creative
BRAND_KEYS = ["logo", "brand_guidelines", "brand_colors", "media_source", "product_media", "pronunciation",
              "language", "language_other", "platforms", "sizes", "custom_size", "file_format", "subtitles",
              "subtitle_language", "subtitle_language_other", "vo_style", "voice", "creative_style",
              "creative_style_other", "cta", "cta_other", "mandatory_text", "design_style", "rules", "approver"]


def _empty(v) -> bool:
    return catalog._empty(v)


def brand_memory(store, index, p: dict) -> dict:
    """Brand answers from the client's latest other brief that has any, for fields the new brief has and lacks."""
    keys = {f["key"] for f in catalog.type_fields(p["creative_type"])}
    for row in index.rows({"client_id": p["client_id"]}, limit=6):
        if row["id"] == p["id"]:
            continue
        prev = store.get_doc("projects", row["id"]) or {}
        b = prev.get("brief") or {}
        got = {k: b[k] for k in BRAND_KEYS if k in keys and not _empty(b.get(k))}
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


def from_page(url: str, llm=None, fetch=None) -> dict:
    """Read the product page. Returns {"fields": {...}, "images": [...], "note": str}."""
    from ..ingest import product
    fetch = fetch or (lambda u: product.fetch(u, quick=True))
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
    if llm is not None and text.strip():
        try:
            got = llm.structured(stage="brief_points", system=SYSTEM, user=f"Product: {name}\n\nPage text:\n{text[:12000]}",
                                 schema=_Points)
            pts = [x.point.strip().rstrip(".") for x in got.points
                   if x.point.strip() and product.quote_in_source(x.evidence, text)][:5]
            if pts:
                fields["key_highlights"] = "\n".join(f"- {x}" for x in pts)
        except Exception as e:  # noqa: BLE001 - the points are a bonus
            log.info("selling points skipped: %s", e)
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
