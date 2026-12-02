"""Severity aggregation -> decision + the concrete next step for a human."""
from __future__ import annotations

from ..money import fmt_inr
from ..schemas import SEVERITY_RANK, Decision, RuleResult, Severity

NEXT_ACTIONS: dict[str, str] = {
    "R00": "Re-request a clear PDF from the vendor, or key the invoice in manually.",
    "R01": "Ask the vendor to re-issue the invoice with the missing fields.",
    "R02": "Check the figures against the original; if the vendor's maths is wrong, request a corrected invoice.",
    "R03": "Compare the extracted values with the PDF by eye before proceeding.",
    "R04": "Do not pay. Route to procurement: vendor must be onboarded/approved first.",
    "R05": "Ask the vendor to confirm their GSTIN; without a valid GSTIN we lose input tax credit.",
    "R06": "Call the vendor on the phone number in the vendor master — NOT the one on the invoice — to confirm the bank change before paying.",
    "R07": "Confirm the correct PO with the requester and attach it, then approve.",
    "R08": "Reject and tell the vendor to bill against their own PO.",
    "R09": "Reject, or ask procurement to raise a new PO / amendment.",
    "R10": "Ask procurement whether the price change was agreed; request a credit note if not.",
    "R11": "Check goods receipt; ask the vendor for a corrected invoice for the remaining quantity only.",
    "R12": "Ask procurement to amend the PO for the extra amount, or ask the vendor for a corrected invoice.",
    "R13": "Do not pay. Reply to the vendor that this invoice was already processed.",
    "R14": "Ask the vendor for a corrected tax invoice with the right GST type (CGST+SGST vs IGST).",
    "R15": "Confirm the invoice date with the vendor.",
    "R16": "Confirm the currency and exchange-rate terms with procurement.",
    "R99": "Re-run the invoice; if it fails again, process it manually.",
}
BUSY_ACTION = ("Use \"Try reading again\" on the run page in a minute; the AI service was only busy. "
               "If it keeps failing, key the invoice in manually.")


def _action_for(issue: RuleResult, default: str) -> str:
    if issue.code == "R00" and issue.evidence.get("busy"):
        return BUSY_ACTION
    return NEXT_ACTIONS.get(issue.code, default)


def top_severity(results: list[RuleResult]) -> Severity:
    return max((r.severity for r in results), key=lambda s: SEVERITY_RANK[s], default=Severity.PASS)


def decide(results: list[RuleResult]) -> Decision:
    sev = top_severity(results)
    if sev == Severity.BLOCK:
        return Decision.REJECTED
    if sev == Severity.HOLD:
        return Decision.NEEDS_REVIEW
    if sev == Severity.WARN:
        return Decision.APPROVED_WITH_NOTE
    return Decision.APPROVED


# Within a severity, which issue leads the summary: fraud and money-at-risk first, data quality after.
PRIORITY = ["R06", "R13", "R04", "R08", "R09", "R10", "R12", "R14", "R02", "R07", "R11", "R05", "R01", "R03",
            "R16", "R15", "R00", "R99"]


def ranked_issues(results: list[RuleResult]) -> list[RuleResult]:
    issues = [r for r in results if r.severity in (Severity.WARN, Severity.HOLD, Severity.BLOCK)]
    rank = {c: i for i, c in enumerate(PRIORITY)}
    return sorted(issues, key=lambda r: (-SEVERITY_RANK[r.severity], rank.get(r.code, 99)))


def next_action(decision: Decision, results: list[RuleResult], total: object, vendor_name: str | None,
                due_date: str | None) -> str:
    issues = ranked_issues(results)
    if decision in (Decision.REJECTED, Decision.NEEDS_REVIEW) and issues:
        return _action_for(issues[0], "Review the flagged issues.")
    amt = fmt_inr(total) if total is not None else "the invoice amount"  # type: ignore[arg-type]
    when = f" by {due_date}" if due_date else ""
    pay = f"Schedule payment of {amt} to {vendor_name or 'the vendor'}{when}, to the bank account on the vendor master."
    if decision == Decision.APPROVED_WITH_NOTE and issues:
        return pay + " Also: " + _action_for(issues[0], "note the flagged item.")
    return pay
