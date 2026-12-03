"""Three-tier duplicate detection against all non-rejected invoice history.

Tier 1: identical file (SHA-256).
Tier 2: same vendor + same normalized invoice number (catches 'INV-2041' vs 'INV2041-R').
Tier 3: fuzzy match on same vendor, near-identical total, close date, same lines (catches re-numbered re-sends).
"""
from __future__ import annotations

import json
from datetime import date
from decimal import Decimal
from typing import Any

from rapidfuzz import fuzz
from rapidfuzz.utils import default_process
from sqlmodel import Session, col, select

from ..models import Invoice
from ..money import from_str
from ..policy import Policy
from ..schemas import NormInvoice


def _lines_text(lines: list[dict[str, Any]]) -> str:
    return " | ".join(f"{ln.get('description', '')} {ln.get('qty', '')} {ln.get('amount', '')}" for ln in lines)


def _total_score(a: Decimal | None, b: Decimal) -> float:
    if a is None or b == 0:
        return 0.0
    diff = abs(a - b)
    if diff <= 1:
        return 1.0
    return max(0.0, 1.0 - float(diff / (b * Decimal("0.02"))))  # decays to 0 at 2% apart


def _date_score(a: date | None, b: date | None, window: int) -> float:
    if a is None or b is None:
        return 0.5
    days = abs((a - b).days)
    return 1.0 if days <= window else max(0.0, 1.0 - (days - window) / window)


def file_duplicate(session: Session, file_hash: str, exclude_run_ids: set[int]) -> dict[str, Any] | None:
    """Tier 1 on its own, done at ingest: the exact same file (SHA-256) is already on record as a live invoice.
    It needs no extracted fields, so it still catches a re-upload whose reading failed."""
    rows = session.exec(select(Invoice).where(Invoice.file_hash == file_hash,
                                              col(Invoice.status).not_in(["rejected", "superseded"]))
                        .order_by(col(Invoice.id))).all()
    for r in rows:
        if r.run_id is None or r.run_id not in exclude_run_ids:
            return {"is_duplicate": True, "tier": 1, "score": 1.0, "compared": len(rows),
                    "match": {"invoice_id": r.id, "invoice_no": r.invoice_no, "total": r.total, "status": r.status,
                              "run_id": r.run_id, "origin": r.origin,
                              "invoice_date": r.invoice_date.isoformat() if r.invoice_date else None},
                    "detail": f"Exact same file was already processed as {r.invoice_no or f'run #{r.run_id}'} ({r.status})"}
    return None


def check_duplicates(
    session: Session, inv: NormInvoice, vendor_id: int | None, file_hash: str, policy: Policy,
    exclude_run_ids: set[int] | None = None,
) -> dict[str, Any]:
    # rejected invoices were never paid, and a superseded one was replaced by a re-read of the same file
    rows = list(session.exec(select(Invoice).where(col(Invoice.status).not_in(["rejected", "superseded"]))).all())
    skip = exclude_run_ids or set()
    rows = [r for r in rows if r.run_id is None or r.run_id not in skip]

    def view(r: Invoice) -> dict[str, Any]:
        return {"invoice_id": r.id, "invoice_no": r.invoice_no, "invoice_date": r.invoice_date.isoformat()
                if r.invoice_date else None, "total": r.total, "status": r.status, "run_id": r.run_id,
                "origin": r.origin}

    for r in rows:
        if r.file_hash == file_hash:
            return {"is_duplicate": True, "tier": 1, "score": 1.0, "match": view(r),
                    "detail": f"Exact same file was already processed as {r.invoice_no} ({r.status})",
                    "compared": len(rows)}

    same_vendor = [r for r in rows if vendor_id is not None and r.vendor_id == vendor_id]
    if inv.invoice_no_norm:
        for r in same_vendor:
            if r.invoice_no_norm == inv.invoice_no_norm:
                return {"is_duplicate": True, "tier": 2, "score": 1.0, "match": view(r),
                        "detail": (f"Invoice number '{inv.invoice_no}' normalizes to '{inv.invoice_no_norm}', "
                                   f"same as already-{r.status} {r.invoice_no}"),
                        "compared": len(rows)}

    inv_lines = [{"description": ln.description, "qty": str(ln.qty) if ln.qty is not None else "",
                  "amount": str(ln.amount) if ln.amount is not None else ""} for ln in inv.lines]
    inv_text = _lines_text(inv_lines)
    best: dict[str, Any] | None = None
    window = policy.duplicates.date_window_days
    for r in same_vendor:
        t = _total_score(inv.total, from_str(r.total))
        d = _date_score(inv.invoice_date, r.invoice_date, window)
        hist_lines = json.loads(r.lines_json or "[]")
        sim = fuzz.token_set_ratio(inv_text, _lines_text(hist_lines), processor=default_process) / 100.0 if inv_text and hist_lines else 0.0
        score = round(0.45 * t + 0.20 * d + 0.35 * sim, 3)
        if best is None or score > best["score"]:
            best = {"score": score, "match": view(r), "components": {"total": round(t, 3), "date": round(d, 3),
                                                                    "lines": round(sim, 3)}}
    if best is None:
        return {"is_duplicate": False, "tier": None, "score": 0.0, "match": None,
                "detail": f"No earlier invoices from this vendor among the {len(rows)} on record",
                "compared": len(rows)}
    is_dup = best["score"] >= float(policy.duplicates.fuzzy_hold_score)
    return {"is_duplicate": is_dup, "tier": 3 if is_dup else None, "score": best["score"],
            "match": best["match"], "components": best["components"],
            "detail": (f"Closest prior invoice {best['match']['invoice_no']}, similarity {best['score']:.2f}"),
            "compared": len(rows)}
