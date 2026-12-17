"""One fast, free AI call for small jobs (e.g. reading selling points off a product page).

Unlike the script pipeline's client this never queues behind other calls, never retries and has a hard
time budget, so a busy free tier can't make the user wait. Providers are tried in order, each only if
its key is set: Groq (free tier, very fast), xAI Grok, then the app's main provider (Gemini free tier).
Returns None when none of them answers in time; callers treat the AI part as a bonus."""
from __future__ import annotations

import json
import logging
import os
import time
from typing import Optional, TypeVar

from pydantic import BaseModel

from .config import settings

T = TypeVar("T", bound=BaseModel)
log = logging.getLogger(__name__)


def _providers() -> list[tuple[str, str, str, str]]:
    """(name, base_url, api_key, model) for each provider that has a key."""
    out = []
    groq = os.environ.get("GROQ_API_KEY", "").strip()
    if groq:
        out.append(("groq", "https://api.groq.com/openai/v1", groq, os.environ.get("QUICK_GROQ_MODEL", "llama-3.3-70b-versatile")))
    xai = os.environ.get("XAI_API_KEY", "").strip()
    if xai:
        out.append(("xai", "https://api.x.ai/v1", xai, os.environ.get("QUICK_XAI_MODEL", "grok-3-mini")))
    if settings.llm_provider not in ("openai", "demo") and settings.llm_api_key and settings.model_extract:
        if not any(n == settings.llm_provider for n, *_ in out):
            out.append((settings.llm_provider, settings.llm_base_url, settings.llm_api_key,
                        settings.model_extract.split(",")[0].strip()))
    return out


def ask(*, system: str, user: str, schema: type[T], budget: float = 9.0) -> Optional[T]:
    if settings.llm_provider == "demo":
        return None
    from openai import OpenAI
    end = time.time() + budget
    js = json.dumps(schema.model_json_schema(), separators=(",", ":"))
    for name, base, key, model in _providers():
        left = end - time.time()
        if left < 1.5:
            break
        t0 = time.time()
        try:
            client = OpenAI(api_key=key, base_url=base or None, timeout=left, max_retries=0)
            r = client.chat.completions.create(
                model=model, temperature=0.2, response_format={"type": "json_object"},
                messages=[{"role": "system", "content": system + "\n\nReply with ONLY a JSON object matching this schema:\n" + js},
                          {"role": "user", "content": user}])
            text = (r.choices[0].message.content or "") if r.choices else ""
            out = schema.model_validate_json(text[text.find("{"):] if "{" in text else text)
            log.info("quick llm %s/%s %.1fs", name, model, time.time() - t0)
            return out
        except Exception as e:  # noqa: BLE001 - try the next provider, or give up quietly
            log.info("quick llm %s/%s failed after %.1fs: %s", name, model, time.time() - t0, str(e)[:160])
    return None
