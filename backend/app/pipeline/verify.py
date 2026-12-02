"""Verification: treat extraction as untrusted until objective checks pass.

Trust is derived from arithmetic, grounding against the PDF text layer, GSTIN checksums and
required fields, never from the model's self-reported confidence.
"""
from __future__ import annotations

import re
from decimal import Decimal
from typing import Any

from .. import gstin as G
from ..money import ZERO, fmt_inr, parse_amount, q2
from ..policy import Policy
from ..schemas import ExtractedInvoice


def _check(name: str, group: str, passed: bool | None, detail: str, **evidence: Any) -> dict[str, Any]:
    return {"name": name, "group": group, "passed": passed, "detail": detail, "evidence": evidence}


def _norm_text(text: str) -> str:
    # drop thousands separators / currency symbol but keep whitespace as a token boundary,
    # otherwise adjacent numbers ("998315 60,480.00") would glue together
    return re.sub(r"\s+", " ", re.sub(r"[,₹]", "", text)).upper()


def _amount_variants(d: Decimal) -> list[str]:
    d2 = q2(d)
    out = {f"{d2:.2f}"}
    if d2 == d2.to_integral_value():
        out.add(f"{int(d2)}")
    return sorted(out, key=len, reverse=True)


def _grounded_amount(d: Decimal, text_norm: str) -> bool:
    for v in _amount_variants(d):
        # require the number not to be part of a longer number (e.g. 500 inside 1500.00)
        if re.search(rf"(?<!\d)(?<!\d\.){re.escape(v)}(?!\d)", text_norm):
            return True
    return False


def verify(x: ExtractedInvoice, text_layer: str | None, doc_kind: str, policy: Policy) -> dict[str, Any]:
    tol = policy.arithmetic_tolerance_abs
    checks: list[dict[str, Any]] = []

    # --- required fields --------------------------------------------------------------
    missing = [
        label for label, val in (
            ("invoice number", x.invoice_number),
            ("invoice date", x.invoice_date),
            ("total", parse_amount(x.total)),
            ("vendor", x.vendor_name or x.vendor_gstin),
        ) if not val
    ]
    checks.append(_check(
        "required_fields", "required", not missing,
        "All required fields present" if not missing else "Missing: " + ", ".join(missing),
        missing=missing,
    ))

    # --- arithmetic ---------------------------------------------------------------------
    arith_issues: list[str] = []
    for i, li in enumerate(x.line_items, start=1):
        qty, unit, amt = parse_amount(li.qty), parse_amount(li.unit_price), parse_amount(li.amount)
        if qty is not None and unit is not None and amt is not None:
            expected = q2(qty * unit)
            ok = abs(expected - amt) <= tol
            checks.append(_check(
                f"line_{i}_qty_x_price", "arithmetic", ok,
                f"Line {i}: {qty} × {fmt_inr(unit)} = {fmt_inr(expected)}"
                + ("" if ok else f", but invoice shows {fmt_inr(amt)}"),
                line=i, qty=str(qty), unit_price=str(unit), expected=str(expected), printed=str(amt),
            ))
            if not ok:
                arith_issues.append(f"line {i} amount")

    amounts = [parse_amount(li.amount) for li in x.line_items]
    line_sum = sum((a for a in amounts if a is not None), ZERO) if any(a is not None for a in amounts) else None
    subtotal = parse_amount(x.subtotal)
    total = parse_amount(x.total)
    tax_amounts = [parse_amount(t.amount) for t in x.tax_lines]
    tax_sum = sum((t for t in tax_amounts if t is not None), ZERO)

    if x.tax_inclusive:
        if line_sum is not None and total is not None:
            ok = abs(line_sum - total) <= tol
            checks.append(_check(
                "lines_sum_to_total_incl_tax", "arithmetic", ok,
                f"Tax-inclusive lines sum to {fmt_inr(line_sum)}; total shows {fmt_inr(total)}",
                line_sum=str(line_sum), total=str(total),
            ))
            if not ok:
                arith_issues.append("lines vs total")
        if subtotal is not None and total is not None and x.tax_lines:
            ok = abs(subtotal + tax_sum - total) <= tol
            checks.append(_check(
                "subtotal_plus_tax_equals_total", "arithmetic", ok,
                f"Net {fmt_inr(subtotal)} + included tax {fmt_inr(tax_sum)} = {fmt_inr(subtotal + tax_sum)}; total {fmt_inr(total)}",
            ))
            if not ok:
                arith_issues.append("subtotal + tax vs total")
    else:
        if line_sum is not None and subtotal is not None:
            ok = abs(line_sum - subtotal) <= tol
            checks.append(_check(
                "lines_sum_to_subtotal", "arithmetic", ok,
                f"Line amounts sum to {fmt_inr(line_sum)}; subtotal shows {fmt_inr(subtotal)}"
                + ("" if ok else f" (off by {fmt_inr(abs(line_sum - subtotal))})"),
                line_sum=str(line_sum), subtotal=str(subtotal),
            ))
            if not ok:
                arith_issues.append("lines vs subtotal")
        base = subtotal if subtotal is not None else line_sum
        if base is not None and total is not None:
            ok = abs(base + tax_sum - total) <= tol
            checks.append(_check(
                "subtotal_plus_tax_equals_total", "arithmetic", ok,
                f"{fmt_inr(base)} + tax {fmt_inr(tax_sum)} = {fmt_inr(base + tax_sum)}; total shows {fmt_inr(total)}",
                base=str(base), tax=str(tax_sum), total=str(total),
            ))
            if not ok:
                arith_issues.append("subtotal + tax vs total")
        if base is not None:
            for t in x.tax_lines:
                rate, amt = parse_amount(t.rate), parse_amount(t.amount)
                if rate is None or amt is None:
                    continue
                expected = q2(base * rate / 100)
                ok = abs(expected - amt) <= tol
                checks.append(_check(
                    f"tax_{(t.type or 'tax').lower()}_rate", "arithmetic", ok,
                    f"{t.type} @ {rate}% of {fmt_inr(base)} = {fmt_inr(expected)}; invoice shows {fmt_inr(amt)}",
                ))
                if not ok:
                    arith_issues.append(f"{t.type} amount")

    # --- grounding ------------------------------------------------------------------------
    grounding_failed: list[str] = []
    if doc_kind == "digital" and text_layer:
        tn = _norm_text(text_layer)
        if x.invoice_number:
            inv_key = re.sub(r"[^0-9A-Z]", "", x.invoice_number.upper())
            alnum_text = re.sub(r"[^0-9A-Z]", "", tn)
            ok = bool(inv_key) and inv_key in alnum_text
            checks.append(_check("grounded_invoice_number", "grounding", ok,
                                 f"Invoice number '{x.invoice_number}' {'found' if ok else 'NOT found'} in PDF text"))
            if not ok:
                grounding_failed.append("invoice number")
        for label, val in (("total", total), ("subtotal", subtotal)):
            if val is None:
                continue
            ok = _grounded_amount(val, tn)
            checks.append(_check(f"grounded_{label}", "grounding", ok,
                                 f"{label.title()} {fmt_inr(val)} {'found' if ok else 'NOT found'} in PDF text"))
            if not ok:
                grounding_failed.append(label)
        if x.vendor_gstin:
            g = G.clean(x.vendor_gstin) or ""
            ok = g in tn
            checks.append(_check("grounded_vendor_gstin", "grounding", ok,
                                 f"Vendor GSTIN {g} {'found' if ok else 'NOT found'} in PDF text"))
            if not ok:
                grounding_failed.append("vendor GSTIN")
    else:
        checks.append(_check("grounding", "grounding", None,
                             "Scanned document: no text layer to ground against, so relying on arithmetic checks"))

    # --- GSTIN ----------------------------------------------------------------------------
    gstin_issues: list[str] = []
    if x.vendor_gstin:
        ok = G.is_valid(x.vendor_gstin)
        checks.append(_check("vendor_gstin_checksum", "gstin", ok,
                             f"Vendor GSTIN {G.clean(x.vendor_gstin)}: {G.explain_invalid(x.vendor_gstin)}"))
        if not ok:
            gstin_issues.append("vendor GSTIN checksum")
    if x.buyer_gstin:
        ok = G.is_valid(x.buyer_gstin) and G.clean(x.buyer_gstin) == policy.company.gstin
        checks.append(_check(
            "buyer_gstin_is_us", "gstin", ok,
            f"Billed-to GSTIN {G.clean(x.buyer_gstin)} "
            + ("matches our GSTIN" if ok else f"does not match our GSTIN {policy.company.gstin}"),
        ))
        if not ok:
            gstin_issues.append("buyer GSTIN")

    if missing or arith_issues or grounding_failed:
        trust = "low"
    elif gstin_issues or doc_kind != "digital":
        trust = "medium"
    else:
        trust = "high"

    failed = [c["name"] for c in checks if c["passed"] is False]
    return {
        "trust_level": trust,
        "checks": checks,
        "failed": failed,
        "missing_fields": missing,
        "arithmetic_issues": arith_issues,
        "grounding_failed": grounding_failed,
        "gstin_issues": gstin_issues,
        "grounding_performed": doc_kind == "digital" and bool(text_layer),
        "passed_count": sum(1 for c in checks if c["passed"] is True),
        "total_count": sum(1 for c in checks if c["passed"] is not None),
    }
