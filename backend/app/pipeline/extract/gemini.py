"""Gemini native-PDF extraction with structured output (Pydantic response_schema).

Free-tier Flash models are often briefly overloaded (429/503) or slow (504). Each model in
settings.gemini_models gets a turn (the first one twice), with growing back-off between attempts, and the
whole thing is capped at TOTAL_BUDGET_S so a busy service costs under a minute, not two. If every attempt
was transient, ExtractorBusy tells the pipeline "busy, try again" rather than "unreadable".
"""
from __future__ import annotations

import logging
import random
import time
from pathlib import Path
from typing import Any

import httpx

from ...config import settings
from ...schemas import ExtractedInvoice
from .base import EXTRACTION_PROMPT, ExtractionError, ExtractorBusy

log = logging.getLogger(__name__)

TRANSIENT_CODES = {429, 500, 503, 504}
BACKOFF_S = [2.0, 5.0]  # after the 1st attempt, then after every later one
JITTER = 0.2  # ±20%, so simultaneous uploads don't retry in lock-step
TOTAL_BUDGET_S = 45.0  # across all attempts and waits
MIN_ATTEMPT_S = 3.0  # not worth starting a call with less time than this left

# seams for tests: no real waiting, no real network
_now = time.monotonic
_sleep = time.sleep


def _client(timeout_s: float) -> Any:
    from google import genai
    from google.genai import types

    return genai.Client(api_key=settings.gemini_api_key,
                        http_options=types.HttpOptions(timeout=int(timeout_s * 1000)))


def attempt_plan(models: list[str]) -> list[str]:
    """The first model gets a second try (overload is usually momentary); later models one try each."""
    return [models[0], *models] if models else []


def _transient(exc: Exception) -> bool:
    from google.genai import errors

    if isinstance(exc, errors.APIError):
        return getattr(exc, "code", None) in TRANSIENT_CODES
    return isinstance(exc, (httpx.TimeoutException, httpx.TransportError))  # our own timeout, dropped connection


def _call(model: str, timeout_s: float, contents: list[Any]) -> Any:
    from google.genai import types

    config = types.GenerateContentConfig(
        temperature=0, response_mime_type="application/json", response_schema=ExtractedInvoice,
    )
    # Hold the client for the whole call. genai.Client closes its HTTP connection in __del__, so writing
    # _client(t).models.generate_content(...) let the unreferenced client be collected mid-request ("Cannot
    # send a request, as the client has been closed"). The with-block keeps it alive and closes it after.
    with _client(timeout_s) as client:
        return client.models.generate_content(model=model, contents=contents, config=config)


class GeminiExtractor:
    name = "gemini"

    def available(self) -> bool:
        return bool(settings.gemini_api_key)

    def extract(self, path: Path, file_hash: str) -> ExtractedInvoice:
        from google.genai import types

        contents = [types.Part.from_bytes(data=path.read_bytes(), mime_type="application/pdf"), EXTRACTION_PROMPT]
        plan = attempt_plan(settings.gemini_models)
        deadline = _now() + TOTAL_BUDGET_S
        failures: list[str] = []
        for i, model in enumerate(plan):
            left = deadline - _now()
            if left < MIN_ATTEMPT_S:
                break
            try:
                return _parse(_call(model, min(settings.llm_timeout_s, left), contents))
            except ExtractionError:
                raise  # the model answered, but not with a usable invoice: retrying won't help
            except Exception as exc:
                if not _transient(exc):
                    raise
                failures.append(f"{model}: {getattr(exc, 'code', None) or type(exc).__name__}")
                log.warning("gemini %s busy (%s), attempt %d/%d", model, failures[-1], i + 1, len(plan))
            if i + 1 < len(plan):
                wait = BACKOFF_S[min(i, len(BACKOFF_S) - 1)] * random.uniform(1 - JITTER, 1 + JITTER)
                if deadline - _now() - wait < MIN_ATTEMPT_S:
                    break
                _sleep(wait)
        raise ExtractorBusy(f"Gemini busy on every attempt ({'; '.join(failures) or 'no time left'})")


def _parse(resp: Any) -> ExtractedInvoice:
    parsed = getattr(resp, "parsed", None)
    if isinstance(parsed, ExtractedInvoice):
        return parsed
    text = getattr(resp, "text", None)
    if not text:
        raise ExtractionError("Gemini returned an empty response")
    try:
        return ExtractedInvoice.model_validate_json(text)
    except Exception as exc:
        raise ExtractionError(f"Gemini output failed schema validation: {exc}") from exc
