"""Run LIVE extraction (Gemini, falling back to Claude) on every demo PDF, save results to
fixtures/live/<sha>.json, and diff the key fields against the committed ground truth.

The committed fixtures in fixtures/extractions/ are never overwritten: they are the offline demo
safety net (and S7's fixture deliberately keeps a realistic misread digit).

    GEMINI_API_KEY=... python scripts/warm_cache.py [--store-db]
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import settings  # noqa: E402
from app.money import parse_amount  # noqa: E402
from app.pipeline.extract.claude import ClaudeExtractor  # noqa: E402
from app.pipeline.extract.fixture import load_fixture  # noqa: E402
from app.pipeline.extract.gemini import GeminiExtractor  # noqa: E402
from app.pipeline.ingest import sha256_file  # noqa: E402
from app.pipeline.normalize import invoice_no_norm, po_norm  # noqa: E402

KEY_FIELDS = ["vendor_gstin", "invoice_number", "invoice_date", "po_reference", "subtotal", "total", "bank_account"]
MONEY = {"subtotal", "total"}


def same(field: str, a: object, b: object) -> bool:
    if field in MONEY:
        return parse_amount(a) == parse_amount(b)
    if field == "invoice_number":
        return invoice_no_norm(str(a or "")) == invoice_no_norm(str(b or ""))
    if field == "po_reference":
        return po_norm(str(a or "")) == po_norm(str(b or ""))
    return str(a or "").replace(" ", "").upper() == str(b or "").replace(" ", "").upper()


def main() -> int:
    extractors = [e for e in (GeminiExtractor(), ClaudeExtractor()) if e.available()]
    if not extractors:
        print("No live extractor configured (set GEMINI_API_KEY or ANTHROPIC_API_KEY).")
        return 1
    settings.live_fixtures_dir.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((settings.demo_dir / "manifest.json").read_text(encoding="utf-8"))["scenarios"]
    total_ok = total = 0
    for sc in manifest:
        path = settings.demo_dir / sc["file"]
        sha = sha256_file(path)
        live = None
        for ex in extractors:
            try:
                live = ex.extract(path, sha)
                used = ex.name
                break
            except Exception as exc:
                print(f"  {sc['id']} {ex.name} failed: {exc}")
        if live is None:
            continue
        (settings.live_fixtures_dir / f"{sha}.json").write_text(
            json.dumps({**live.model_dump(), "_meta": {"extractor": used, "scenario": sc["id"]}}, indent=2,
                       ensure_ascii=False), encoding="utf-8")
        gt = load_fixture(sha)
        diffs = []
        for f in KEY_FIELDS:
            a, b = getattr(live, f), getattr(gt, f) if gt else None
            total += 1
            if same(f, a, b):
                total_ok += 1
            else:
                diffs.append(f"{f}: live={a!r} truth={b!r}")
        n_lines = (len(live.line_items), len(gt.line_items) if gt else None)
        print(f"{sc['id']} [{used}] lines live/truth={n_lines} " + ("OK" if not diffs else "DIFF " + "; ".join(diffs)))
    print(f"key-field agreement: {total_ok}/{total}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
