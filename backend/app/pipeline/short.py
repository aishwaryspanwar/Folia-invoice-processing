"""Short reasons: a one-line version (about 12 words at most) of each rule outcome and of a whole decision.

The UI shows these by default and keeps the full rule message for "Details" and the run page. They are derived
from the stored rule results when a response is built, so existing runs get them too and nothing is lost.
"""
from __future__ import annotations

from collections.abc import Iterable
from typing import Protocol

from ..schemas import SEVERITY_RANK, Severity
from .decide import PRIORITY

# keyed by rule title, because one code can fail in several ways (R07: inferred, ambiguous or missing PO)
SHORT_BY_TITLE: dict[str, str] = {
    "AI reading service busy": "AI service busy, try reading again shortly",
    "Extraction failed": "Could not read this invoice automatically",
    "Not read again": "Same file already on record, not read again",
    "Required fields missing": "Required fields are missing from the invoice",
    "Numbers don't add up": "Line totals or tax do not add up",
    "Arithmetic not checkable": "No line amounts printed to cross-check",
    "Scanned: values not grounded": "Scanned copy, values not confirmed in the text",
    "Extracted values not found in document": "Read values not found in the PDF",
    "Unknown vendor": "Vendor is not in the vendor master",
    "Vendor not approved": "Vendor is not approved for payment",
    "Vendor matched by name only": "Vendor matched by name only, no GSTIN",
    "GSTIN problem": "GSTIN is invalid or does not match the vendor",
    "Bank details changed: fraud risk": "Bank account differs from vendor master",
    "PO inferred, not quoted": "PO not quoted on the invoice, only inferred",
    "Ambiguous PO match": "More than one PO could match",
    "No matching PO": "No matching purchase order found",
    "PO belongs to another vendor": "PO belongs to a different vendor",
    "PO is closed": "PO is closed to new invoices",
    "PO fully billed": "PO has no balance left",
    "Price over tolerance": "Unit price above the PO, beyond tolerance",
    "Line not on PO": "An invoice line is not on the PO",
    "Small price variance (within tolerance)": "Small price variance, within tolerance",
    "Quantity exceeds PO": "Billed quantity exceeds the PO quantity",
    "Over-billing the PO": "Invoice exceeds the remaining PO balance",
    "Slightly over PO balance (within tolerance)": "Slightly over PO balance, within tolerance",
    "Duplicate invoice": "Duplicate of an invoice already processed",
    "Near-certain duplicate": "Near-certain duplicate of an earlier invoice",
    "Possible duplicate": "Possible duplicate of an earlier invoice",
    "No GST lines": "No GST shown on the invoice",
    "Vendor state unknown": "Vendor state unknown, GST type unchecked",
    "Wrong GST type": "Wrong GST type for this supply",
    "Unusual dates": "Invoice dates look unusual",
    "Currency mismatch": "Invoice currency differs from the PO",
}

DECISION_SHORT = {
    "APPROVED": "All checks passed, matches its PO",
    "NEEDS_REVIEW": "Needs a person to check",
    "REJECTED": "Rejected by policy",
}


class RuleLike(Protocol):
    code: str
    severity: str | Severity
    title: str


def short_for(rule: RuleLike) -> str:
    """The one-line reason for a single rule result (its title when no shorter wording is needed)."""
    return SHORT_BY_TITLE.get(rule.title, rule.title)


def _sev(rule: RuleLike) -> Severity:
    return Severity(rule.severity) if not isinstance(rule.severity, Severity) else rule.severity


def short_reason(decision: str | None, rules: Iterable[RuleLike]) -> str | None:
    """One line for a whole decision: the leading issue (same order as the long summary), else a plain verdict."""
    if decision is None:
        return None
    rank = {c: i for i, c in enumerate(PRIORITY)}
    issues = sorted((r for r in rules if _sev(r) in (Severity.WARN, Severity.HOLD, Severity.BLOCK)),
                    key=lambda r: (-SEVERITY_RANK[_sev(r)], rank.get(r.code, 99)))
    if issues:
        return short_for(issues[0])
    return DECISION_SHORT.get(decision, DECISION_SHORT["APPROVED"])
