"""Ingest: hash the file, count pages, decide digital vs scanned from the text layer."""
from __future__ import annotations

import hashlib
import logging
from pathlib import Path
from typing import Any

import pdfplumber

log = logging.getLogger(__name__)

TEXT_CHAR_THRESHOLD = 40


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def ingest(path: Path) -> dict[str, Any]:
    file_hash = sha256_file(path)
    size = path.stat().st_size
    pages = 0
    chars = 0
    text_parts: list[str] = []
    try:
        with pdfplumber.open(str(path)) as pdf:
            pages = len(pdf.pages)
            for page in pdf.pages:
                chars += len(page.chars)
                text_parts.append(page.extract_text() or "")
    except Exception as exc:  # malformed PDF: still continue, extractor may cope
        log.warning("pdfplumber failed on %s: %s", path.name, exc)
    kind = "digital" if chars > TEXT_CHAR_THRESHOLD else "scanned"
    text = "\n".join(text_parts)
    return {
        "file_hash": file_hash,
        "size_bytes": size,
        "pages": pages,
        "text_chars": chars,
        "doc_kind": kind,
        "text_layer": text if kind == "digital" else "",
        "text_preview": text[:600] if kind == "digital" else "",
    }
