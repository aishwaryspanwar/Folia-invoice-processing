"""Gemini native-PDF extraction with structured output (Pydantic response_schema)."""
from __future__ import annotations

import logging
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

        client = genai.Client(
            api_key=settings.gemini_api_key,
            http_options=types.HttpOptions(timeout=int(settings.llm_timeout_s * 1000)),
        )
        resp = client.models.generate_content(
            model=settings.gemini_model,
            contents=[
                types.Part.from_bytes(data=path.read_bytes(), mime_type="application/pdf"),
                EXTRACTION_PROMPT,
            ],
            config=types.GenerateContentConfig(
                temperature=0,
                response_mime_type="application/json",
                response_schema=ExtractedInvoice,
            ),
        )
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
