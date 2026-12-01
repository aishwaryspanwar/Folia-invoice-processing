"""Plain-English summary. Template by default; optional LLM rephrasing constrained to rule facts."""
from __future__ import annotations

import json
import logging

from ..config import settings
from ..money import fmt_inr
from ..schemas import Decision, RuleResult, Severity
from .decide import ranked_issues

log = logging.getLogger(__name__)

LEAD = {
    Decision.APPROVED: "Approved for payment",
    Decision.APPROVED_WITH_NOTE: "Approved, with a note",
    Decision.NEEDS_REVIEW: "Held for human review",
    Decision.REJECTED: "Rejected",
}


def template_summary(decision: Decision, results: list[RuleResult], vendor: str | None, invoice_no: str | None,
                     total: object, po_number: str | None) -> str:
    who = f"{vendor or 'Unknown vendor'} invoice {invoice_no or '(no number)'}"
    amt = f" for {fmt_inr(total)}" if total is not None else ""  # type: ignore[arg-type]
    issues = ranked_issues(results)
    passed = sum(1 for r in results if r.severity == Severity.PASS)
    if decision == Decision.APPROVED:
        return (f"{LEAD[decision]}: {who}{amt} matches {po_number or 'its PO'} and passed all {passed} checks. "
                "No human action is needed.")
    if decision == Decision.APPROVED_WITH_NOTE:
        return f"{LEAD[decision]}: {who}{amt} is safe to pay. Note — {issues[0].message}"
    if decision == Decision.REJECTED:
        blocks = [r for r in issues if r.severity == Severity.BLOCK]
        return f"{LEAD[decision]}: {who}{amt}. {blocks[0].message}"
    holds = [r for r in issues if r.severity == Severity.HOLD]
    more = f" ({len(holds) - 1} other issue{'s' if len(holds) > 2 else ''} also flagged.)" if len(holds) > 1 else ""
    return f"{LEAD[decision]}: {who}{amt}. {holds[0].message}{more}"


def llm_summary(decision: Decision, results: list[RuleResult], fallback: str) -> tuple[str, str]:
    """Returns (summary, source). Never raises; falls back to the template."""
    if not (settings.llm_summary and settings.gemini_api_key):
        return fallback, "template"
    try:
        from google import genai
        from google.genai import types

        facts = [{"code": r.code, "severity": r.severity.value, "message": r.message}
                 for r in results if r.severity != Severity.PASS][:8]
        prompt = (
            "Rewrite this accounts-payable decision as at most 2 short sentences for a CFO. Use ONLY the facts "
            "given; do not add numbers, causes or advice that are not present. Keep amounts exactly as written.\n"
            f"Decision: {decision.value}\nDraft: {fallback}\nRule results: {json.dumps(facts, ensure_ascii=False)}"
        )
        client = genai.Client(api_key=settings.gemini_api_key,
                              http_options=types.HttpOptions(timeout=15000))
        resp = client.models.generate_content(model=settings.gemini_model, contents=prompt,
                                              config=types.GenerateContentConfig(temperature=0))
        text = (resp.text or "").strip()
        return (text, "llm") if text else (fallback, "template")
    except Exception as exc:
        log.warning("LLM summary failed, using template: %s", exc)
        return fallback, "template"
