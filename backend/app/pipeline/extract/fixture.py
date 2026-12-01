"""Offline extractor: committed ground-truth extractions keyed by file SHA-256."""
from __future__ import annotations

import json
from pathlib import Path

from ...config import settings
from ...schemas import ExtractedInvoice
from .base import ExtractionError


def fixture_path(file_hash: str) -> Path:
    return settings.fixtures_dir / f"{file_hash}.json"


def load_fixture(file_hash: str) -> ExtractedInvoice | None:
    p = fixture_path(file_hash)
    if not p.exists():
        return None
    data = json.loads(p.read_text(encoding="utf-8"))
    data.pop("_meta", None)
    return ExtractedInvoice.model_validate(data)


class FixtureExtractor:
    name = "fixture"

    def available(self) -> bool:
        return True

    def extract(self, path: Path, file_hash: str) -> ExtractedInvoice:
        x = load_fixture(file_hash)
        if x is None:
            raise ExtractionError(
                "No offline fixture for this file (only the demo invoices ship with fixtures). "
                "Set GEMINI_API_KEY to extract new uploads."
            )
        return x
