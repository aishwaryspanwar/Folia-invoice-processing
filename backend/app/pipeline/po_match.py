"""PO matching: explicit reference first; otherwise score candidate POs of the same vendor.

Score = 0.4 amount fit + 0.4 line-description similarity + 0.2 date proximity.
An inferred or ambiguous match is surfaced, never auto-approved.
"""
from __future__ import annotations

import json
from datetime import date
from decimal import Decimal
from typing import Any

from rapidfuzz import fuzz
from rapidfuzz.utils import default_process
from sqlmodel import Session, select

from ..models import Invoice, POLine, PurchaseOrder, Vendor
from ..money import ZERO, from_str, q2, to_str
from ..policy import Policy
from ..schemas import NormInvoice
from .normalize import po_digits, po_norm

LINE_SIM_THRESHOLD = 70


def po_view(session: Session, po: PurchaseOrder) -> dict[str, Any]:
    lines = list(session.exec(select(POLine).where(POLine.po_id == po.id).order_by(POLine.line_no)).all())
    vendor = session.get(Vendor, po.vendor_id)
    total, billed = from_str(po.total), from_str(po.billed_amount)
    invoices = list(session.exec(select(Invoice).where(Invoice.po_id == po.id, Invoice.billed == True)).all())  # noqa: E712
    return {
        "id": po.id, "po_number": po.po_number, "vendor_id": po.vendor_id,
        "vendor_name": vendor.name if vendor else None, "currency": po.currency,
        "total": to_str(total), "billed_amount": to_str(billed), "remaining": to_str(total - billed),
        "status": po.status, "created_at": po.created_at.isoformat(), "description": po.description,
        "lines": [{
            "id": ln.id, "line_no": ln.line_no, "description": ln.description, "qty": ln.qty,
            "unit_price": to_str(from_str(ln.unit_price)), "uom": ln.uom, "qty_billed": ln.qty_billed,
            "qty_remaining": str(from_str(ln.qty) - from_str(ln.qty_billed)),
        } for ln in lines],
        "billed_invoices": [{"invoice_no": i.invoice_no, "amount": i.subtotal, "status": i.status,
                             "run_id": i.run_id} for i in invoices],
    }


def pretax_amount(inv: NormInvoice) -> Decimal | None:
    if inv.subtotal is not None:
        return inv.subtotal
    if inv.lines and all(ln.amount is not None for ln in inv.lines):
        return sum((ln.amount for ln in inv.lines if ln.amount is not None), ZERO)
    if inv.total is not None and inv.tax_total is not None:
        return inv.total - inv.tax_total
    return None


def _amount_fit(amount: Decimal | None, remaining: Decimal) -> float:
    if amount is None or remaining <= 0:
        return 0.0
    ratio = float(amount / remaining)
    if ratio <= 1.02:
        return 0.6 + 0.4 * min(ratio, 1.0)
    return max(0.0, 1.0 - (ratio - 1.0))


def _desc_similarity(inv: NormInvoice, po_lines: list[dict[str, Any]]) -> float:
    if not inv.lines or not po_lines:
        return 0.0
    scores = [max(fuzz.token_set_ratio(ln.description, pl["description"], processor=default_process) for pl in po_lines) for ln in inv.lines]
    return sum(scores) / len(scores) / 100.0


def _date_proximity(inv_date: date | None, po_date: date) -> float:
    if inv_date is None:
        return 0.5
    days = (inv_date - po_date).days
    if days < 0:
        return 0.3
    if days <= 90:
        return 1.0
    return max(0.0, 1.0 - (days - 90) / 275)


def pair_lines(inv: NormInvoice, po_lines: list[dict[str, Any]]) -> dict[str, Any]:
    """Greedy pairing by description similarity (>=70), tie-broken by unit-price closeness."""
    if len(inv.lines) == 1 and len(po_lines) > 1:
        return {"mode": "header", "pairs": [], "unmatched_invoice_lines": [],
                "reason": "Invoice has one bundled line against a multi-line PO; comparing at header level"}
    cands: list[tuple[float, float, int, int]] = []
    for ln in inv.lines:
        for j, pl in enumerate(po_lines):
            sim = fuzz.token_set_ratio(ln.description, pl["description"], processor=default_process)
            if sim < LINE_SIM_THRESHOLD:
                continue
            pu = Decimal(pl["unit_price"])
            closeness = 1.0 - min(1.0, float(abs((ln.unit_price or ZERO) - pu) / pu)) if pu else 0.0
            cands.append((sim, closeness, ln.idx, j))
    cands.sort(key=lambda c: (c[0], c[1]), reverse=True)
    used_inv: set[int] = set()
    used_po: set[int] = set()
    pairs: list[dict[str, Any]] = []
    for sim, _cl, i, j in cands:
        if i in used_inv or j in used_po:
            continue
        used_inv.add(i)
        used_po.add(j)
        pairs.append({"inv_idx": i, "po_line_id": po_lines[j]["id"], "po_line_no": po_lines[j]["line_no"],
                      "similarity": round(sim, 1)})
    pairs.sort(key=lambda p: p["inv_idx"])
    unmatched = [ln.idx for ln in inv.lines if ln.idx not in used_inv]
    return {"mode": "line", "pairs": pairs, "unmatched_invoice_lines": unmatched, "reason": ""}


def match_po(session: Session, inv: NormInvoice, vendor: dict[str, Any] | None, policy: Policy) -> dict[str, Any]:
    all_pos = list(session.exec(select(PurchaseOrder)).all())
    amount = pretax_amount(inv)
    result: dict[str, Any] = {
        "match_type": "none", "po": None, "score": None, "candidates": [], "referenced": inv.po_reference,
        "reference_found": None, "line_match": None, "invoice_pretax": to_str(amount),
    }

    # 1) explicit reference
    if inv.po_reference_norm:
        hit = next((p for p in all_pos if po_norm(p.po_number) == inv.po_reference_norm), None)
        if hit is None:
            digits = po_digits(inv.po_reference)
            hits = [p for p in all_pos if po_digits(p.po_number) == digits] if digits else []
            hit = hits[0] if len(hits) == 1 else None
        if hit is not None:
            view = po_view(session, hit)
            result.update(match_type="explicit", po=view, score=1.0, reference_found=True,
                          line_match=pair_lines(inv, view["lines"]),
                          detail=f"Invoice references {inv.po_reference} → {hit.po_number}")
            return result
        result["reference_found"] = False

    # 2) inferred from the vendor's open POs
    if vendor is None:
        result["detail"] = "No vendor resolved, so no candidate POs to score"
        return result
    scored: list[dict[str, Any]] = []
    for p in all_pos:
        if p.vendor_id != vendor["id"] or p.status != "open":
            continue
        view = po_view(session, p)
        remaining = Decimal(view["remaining"])
        if remaining <= 0:
            continue
        a = _amount_fit(amount, remaining)
        d = _desc_similarity(inv, view["lines"])
        t = _date_proximity(inv.invoice_date, p.created_at)
        score = round(0.4 * a + 0.4 * d + 0.2 * t, 3)
        scored.append({"po_number": p.po_number, "score": score,
                       "components": {"amount_fit": round(a, 3), "description": round(d, 3), "date": round(t, 3)},
                       "remaining": view["remaining"], "_view": view})
    scored.sort(key=lambda c: c["score"], reverse=True)
    result["candidates"] = [{k: v for k, v in c.items() if k != "_view"} for c in scored[:4]]
    min_score = float(policy.po_match.min_candidate_score)
    viable = [c for c in scored if c["score"] >= min_score]
    if not viable:
        result["detail"] = (f"Referenced PO {inv.po_reference} not found; " if inv.po_reference else "") + \
            "no open PO for this vendor scores above the threshold"
        return result
    top = viable[0]
    margin = float(policy.po_match.ambiguity_margin)
    ambiguous = len(viable) > 1 and (top["score"] - viable[1]["score"]) < margin
    view = top["_view"]
    result.update(
        match_type="ambiguous" if ambiguous else "inferred", po=view, score=top["score"],
        line_match=pair_lines(inv, view["lines"]),
        detail=(f"Best guess {top['po_number']} (score {top['score']:.2f})"
                + (f", but {viable[1]['po_number']} scores {viable[1]['score']:.2f} — too close to call" if ambiguous else "")),
    )
    return result


def prior_billed_invoices(session: Session, po_id: int) -> list[dict[str, Any]]:
    rows = session.exec(select(Invoice).where(Invoice.po_id == po_id, Invoice.billed == True)).all()  # noqa: E712
    return [{"invoice_no": r.invoice_no, "amount": r.subtotal} for r in rows]


def line_dicts(inv: NormInvoice) -> str:
    return json.dumps([{"description": ln.description, "qty": to_str(ln.qty) if ln.qty is not None else None,
                        "unit_price": to_str(ln.unit_price), "amount": to_str(ln.amount)} for ln in inv.lines])


__all__ = ["match_po", "po_view", "pretax_amount", "pair_lines", "prior_billed_invoices", "line_dicts", "q2"]
