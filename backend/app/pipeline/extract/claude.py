"""Claude fallback extractor: PDF document block + forced tool call for structured output."""
from __future__ import annotations

import base64
from pathlib import Path

from ...config import settings
from ...schemas import ExtractedInvoice
from .base import EXTRACTION_PROMPT, ExtractionError


class ClaudeExtractor:
    name = "claude"

    def available(self) -> bool:
        return bool(settings.anthropic_api_key)

    def extract(self, path: Path, file_hash: str) -> ExtractedInvoice:
        import anthropic

        client = anthropic.Anthropic(api_key=settings.anthropic_api_key, timeout=settings.llm_timeout_s)
        tool = {
            "name": "record_invoice",
            "description": "Record the fields extracted from the invoice.",
            "input_schema": ExtractedInvoice.model_json_schema(),
        }
        msg = client.messages.create(
            model=settings.claude_model,
            max_tokens=4096,
            tools=[tool],
            tool_choice={"type": "tool", "name": "record_invoice"},
            messages=[{
                "role": "user",
                "content": [
                    {"type": "document", "source": {
                        "type": "base64", "media_type": "application/pdf",
                        "data": base64.standard_b64encode(path.read_bytes()).decode(),
                    }},
                    {"type": "text", "text": EXTRACTION_PROMPT},
                ],
            }],
        )
        for block in msg.content:
            if getattr(block, "type", None) == "tool_use":
                try:
                    return ExtractedInvoice.model_validate(block.input)
                except Exception as exc:
                    raise ExtractionError(f"Claude output failed schema validation: {exc}") from exc
        raise ExtractionError("Claude did not return a tool call")
