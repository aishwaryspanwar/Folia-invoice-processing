"""Idempotent extraction: DB cache by SHA-256 -> committed fixtures -> live extractor chain."""
from __future__ import annotations

import logging
import time
from pathlib import Path
from typing import Any

from sqlmodel import Session

from ...config import settings
from ...models import ExtractionCache
from ...schemas import ExtractedInvoice
from .base import Extractor, ExtractorBusy
from .claude import ClaudeExtractor
from .fixture import FixtureExtractor, load_fixture
from .gemini import GeminiExtractor

log = logging.getLogger(__name__)

_ALL: dict[str, Extractor] = {
    "gemini": GeminiExtractor(),
    "claude": ClaudeExtractor(),
    "fixture": FixtureExtractor(),
}
_CHAIN = ["gemini", "claude", "fixture"]


def extractor_chain() -> list[str]:
    primary = settings.extractor if settings.extractor in _ALL else "gemini"
    return _CHAIN[_CHAIN.index(primary):]


def active_extractor_label() -> str:
    for name in extractor_chain():
        if _ALL[name].available():
            return name
    return "none"


def extract_with_cache(session: Session, path: Path, file_hash: str) -> dict[str, Any]:
    """Returns {extraction, extractor, cache, attempts, busy}. extraction is None if all fail; busy is True when
    every live extractor that was tried failed only for temporary reasons (so retrying later should work)."""
    attempts: list[dict[str, Any]] = []
    cached = session.get(ExtractionCache, file_hash)
    if cached:
        return {
            "extraction": ExtractedInvoice.model_validate_json(cached.payload_json),
            "extractor": cached.extractor,
            "cache": "hit",
            "attempts": attempts,
        }
    if settings.use_fixture_cache:
        fx = load_fixture(file_hash)
        if fx is not None:
            _store(session, file_hash, "fixture", fx)
            return {"extraction": fx, "extractor": "fixture", "cache": "fixture", "attempts": attempts}

    for name in extractor_chain():
        ex = _ALL[name]
        if not ex.available():
            attempts.append({"extractor": name, "ok": False, "error": "not configured"})
            continue
        t0 = time.perf_counter()
        try:
            result = ex.extract(path, file_hash)
            attempts.append({"extractor": name, "ok": True, "ms": int((time.perf_counter() - t0) * 1000)})
            _store(session, file_hash, name, result)
            return {"extraction": result, "extractor": name, "cache": "miss", "attempts": attempts}
        except Exception as exc:  # fall through to the next extractor
            log.warning("extractor %s failed: %s", name, exc)
            attempts.append({"extractor": name, "ok": False, "error": str(exc)[:300],
                             "busy": isinstance(exc, ExtractorBusy),
                             "ms": int((time.perf_counter() - t0) * 1000)})
    tried = [a for a in attempts if a["extractor"] != "fixture" and a.get("error") != "not configured"]
    busy = bool(tried) and all(a.get("busy") for a in tried)
    return {"extraction": None, "extractor": None, "cache": "miss", "attempts": attempts, "busy": busy}


def _store(session: Session, file_hash: str, extractor: str, x: ExtractedInvoice) -> None:
    session.merge(ExtractionCache(file_hash=file_hash, extractor=extractor, payload_json=x.model_dump_json()))
    session.commit()
