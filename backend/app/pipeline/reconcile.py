"""Reconciliation: line-level price/qty variance and header-level PO balance."""
from __future__ import annotations

from decimal import Decimal
from typing import Any

from ..money import ZERO, fmt_inr, pct, q2, to_str
from ..policy import Policy
from ..schemas import NormInvoice


def tolerance_for(vendor: dict[str, Any] | None, policy: Policy) -> tuple[Decimal, Decimal, str]:
    """(price_pct, total_pct, source) — a vendor override tightens/loosens both."""
    if vendor and vendor.get("tolerance_override_pct"):
        o = Decimal(vendor["tolerance_override_pct"])
        return o, o, f"vendor override for {vendor['name']} ({o}%)"
    return policy.tolerance.price_pct, policy.tolerance.total_pct, "policy default"


def reconcile(inv: NormInvoice, match: dict[str, Any], vendor: dict[str, Any] | None, policy: Policy) -> dict[str, Any]:
    po = match.get("po")
    if not po:
        return {"performed": False, "reason": "No PO matched; nothing to reconcile against"}
    price_pct_tol, total_pct_tol, tol_source = tolerance_for(vendor, policy)
    po_lines = {pl["id"]: pl for pl in po["lines"]}
    lm = match.get("line_match") or {"mode": "header", "pairs": [], "unmatched_invoice_lines": []}

    lines: list[dict[str, Any]] = []
    if lm["mode"] == "line":
        for pair in lm["pairs"]:
            ln = inv.lines[pair["inv_idx"]]
            pl = po_lines[pair["po_line_id"]]
            po_unit = Decimal(pl["unit_price"])
            inv_unit = ln.unit_price
            variance = pct(inv_unit - po_unit, po_unit) if inv_unit is not None else None
            qty_rem = Decimal(pl["qty_remaining"])
            qty = ln.qty
            if variance is None:
                price_status = "unknown"
            elif variance == 0:
                price_status = "exact"
            elif variance < 0:
                price_status = "under"
            elif variance <= price_pct_tol:
                price_status = "within"
            else:
                price_status = "over"
            lines.append({
                "inv_idx": ln.idx, "description": ln.description, "po_line_id": pl["id"],
                "po_line_no": pl["line_no"], "po_description": pl["description"],
                "invoice_unit_price": to_str(inv_unit), "po_unit_price": to_str(po_unit),
                "variance_pct": str(variance) if variance is not None else None,
                "variance_abs": to_str((inv_unit - po_unit) * (qty or 1)) if inv_unit is not None else None,
                "price_status": price_status,
                "qty": str(qty) if qty is not None else None, "qty_remaining": str(qty_rem),
                "qty_ordered": pl["qty"], "qty_billed": pl["qty_billed"],
                "qty_ok": qty is None or qty <= qty_rem,
                "similarity": pair["similarity"],
            })

    invoice_pretax = Decimal(match["invoice_pretax"]) if match.get("invoice_pretax") else None
    po_total = Decimal(po["total"])
    remaining = Decimal(po["remaining"])
    tol_pct_amount = q2(po_total * total_pct_tol / 100)
    tol_amount = min(tol_pct_amount, policy.tolerance.price_abs)  # stricter of pct vs abs
    allowed = remaining + tol_amount
    over_by = (invoice_pretax - remaining) if invoice_pretax is not None else None
    header = {
        "invoice_pretax": to_str(invoice_pretax), "po_total": to_str(po_total),
        "billed": po["billed_amount"], "remaining": to_str(remaining),
        "tolerance_amount": to_str(tol_amount),
        "tolerance_basis": f"stricter of {total_pct_tol}% of PO ({fmt_inr(tol_pct_amount)}) and {fmt_inr(policy.tolerance.price_abs)}",
        "allowed_max": to_str(allowed),
        "over_by": to_str(over_by) if over_by is not None and over_by > 0 else "0.00",
        "within_balance": invoice_pretax is not None and invoice_pretax <= remaining,
        "within_tolerance": invoice_pretax is not None and invoice_pretax <= allowed,
        "prior_invoices": po.get("billed_invoices", []),
    }
    return {
        "performed": True, "mode": lm["mode"], "lines": lines,
        "unmatched_invoice_lines": [
            {"inv_idx": i, "description": inv.lines[i].description, "amount": to_str(inv.lines[i].amount)}
            for i in lm.get("unmatched_invoice_lines", [])
        ],
        "header": header,
        "price_tolerance_pct": str(price_pct_tol), "tolerance_source": tol_source,
        "max_variance_pct": str(max((Decimal(x["variance_pct"]) for x in lines if x["variance_pct"]), default=ZERO)),
    }
