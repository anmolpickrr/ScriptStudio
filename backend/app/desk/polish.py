"""Spelling and grammar fixes for dictated text, using LanguageTool's free public API (no key, no account).

Only clear typo, grammar and capitalisation fixes are applied, never style rewrites, so the meaning and the
writer's own words stay. Formatting marks (## headings, - bullets, **bold**, ==highlight==, {colour}) are left
alone. If the service is slow, unreachable or the text isn't English, the text comes back unchanged.
Set DESK_POLISH=off to turn it off (nothing is then sent anywhere).
"""
from __future__ import annotations

import json
import os
import re
import urllib.parse
import urllib.request

URL = os.environ.get("DESK_POLISH_URL", "https://api.languagetool.org/v2/check")
KEEP = {"TYPOS", "GRAMMAR", "CASING", "CONFUSED_WORDS", "PUNCTUATION"}
MARK = re.compile(r"\*\*|==|\{/?[a-z#0-9]*\}|^#{1,3} |^- ", re.M)


def enabled() -> bool:
    return os.environ.get("DESK_POLISH", "on").lower() not in ("off", "0", "false", "no")


def check(text: str, timeout: float = 6.0) -> dict:
    data = urllib.parse.urlencode({"text": text, "language": "auto", "preferredVariants": "en-GB",
                                   "level": "default"}).encode()
    req = urllib.request.Request(URL, data=data, headers={"Accept": "application/json", "User-Agent": "brief-desk"})
    with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 - fixed https URL
        return json.loads(r.read().decode())


def apply(text: str, result: dict) -> tuple[str, int]:
    """Apply safe fixes from a LanguageTool result, last first so offsets stay right."""
    lang = ((result.get("language") or {}).get("detectedLanguage") or {}).get("code", "en")
    if not str(lang).startswith("en"):
        return text, 0
    marks = [(x.start(), x.end()) for x in MARK.finditer(text)]
    out, n = text, 0
    for m in sorted(result.get("matches", []), key=lambda x: -x["offset"]):
        cat = ((m.get("rule") or {}).get("category") or {}).get("id", "")
        reps = m.get("replacements") or []
        o, ln = m["offset"], m["length"]
        if cat not in KEEP or not reps or ln <= 0 or ln > 40:
            continue
        if any(a < o + ln and o < b for a, b in marks):
            continue
        new = reps[0].get("value", "")
        if "\n" in new or abs(len(new) - ln) > 20:
            continue
        out = out[:o] + new + out[o + ln:]
        n += 1
    return out, n


def polish(text: str) -> tuple[str, int]:
    if not enabled() or not text.strip() or len(text) > 15000:
        return text, 0
    try:
        return apply(text, check(text))
    except Exception:  # noqa: BLE001 - best effort; the user's text is never lost
        return text, 0
