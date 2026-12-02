"""Gemini native-PDF extraction with structured output (Pydantic response_schema)."""
from __future__ import annotations

import logging
import time
from pathlib import Path

from ...config import settings
from ...schemas import ExtractedInvoice
from .base import EXTRACTION_PROMPT, ExtractionError

log = logging.getLogger(__name__)


class GeminiExtractor:
    name = "gemini"

    def available(self) -> bool:
        return bool(settings.gemini_api_key)

    def extract(self, path: Path, file_hash: str) -> ExtractedInvoice:
        from google import genai
        from google.genai import types

        from google.genai import errors

        client = genai.Client(
            api_key=settings.gemini_api_key,
            http_options=types.HttpOptions(timeout=int(settings.llm_timeout_s * 1000)),
        )
        contents = [types.Part.from_bytes(data=path.read_bytes(), mime_type="application/pdf"), EXTRACTION_PROMPT]
        config = types.GenerateContentConfig(
            temperature=0, response_mime_type="application/json", response_schema=ExtractedInvoice,
        )
        # Transient overload (503/429) is common on free-tier Flash: retry once, then try the fallback model.
        attempts = [settings.gemini_model, settings.gemini_model]
        if settings.gemini_fallback_model and settings.gemini_fallback_model != settings.gemini_model:
            attempts.append(settings.gemini_fallback_model)
        resp = None
        last: Exception | None = None
        for i, model in enumerate(attempts):
            try:
                resp = client.models.generate_content(model=model, contents=contents, config=config)
                break
            except errors.APIError as exc:
                last = exc
                if getattr(exc, "code", None) not in (429, 500, 503, 504):
                    raise
                log.warning("gemini %s busy (%s), attempt %d", model, getattr(exc, "code", "?"), i + 1)
                time.sleep(1.5)
        if resp is None:
            raise ExtractionError(f"Gemini unavailable after retries: {last}")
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
