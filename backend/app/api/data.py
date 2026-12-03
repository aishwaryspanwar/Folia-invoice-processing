from __future__ import annotations

import json
from collections import Counter
from collections.abc import Callable
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends
from sqlmodel import Session, col, select

from ..db import get_session
from ..models import Invoice, PurchaseOrder, RuleResultRow, Run, Vendor
from ..money import ZERO, from_str, to_str
from ..pipeline.extract.cache import active_extractor_label
from ..pipeline.po_match import po_view
from ..pipeline.rules import CATALOGUE
from ..pipeline.vendor import vendor_view
from ..policy import get_policy, raw_policy_text
from .outcomes import OUTCOME_ORDER, Document, documents

router = APIRouter(prefix="/api", tags=["data"])

SEV_RANK = {"WARN": 1, "HOLD": 2, "BLOCK": 3}


@router.get("/vendors")
def vendors(session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    out = []
    for v in session.exec(select(Vendor).order_by(Vendor.name)).all():
        d = vendor_view(v)
        d["po_count"] = len(session.exec(select(PurchaseOrder).where(PurchaseOrder.vendor_id == v.id)).all())
        out.append(d)
    return out


@router.get("/pos")
def pos(session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    out = []
    tol = get_policy().tolerance
    for po in session.exec(select(PurchaseOrder).order_by(PurchaseOrder.po_number)).all():
        view = po_view(session, po)
        total = from_str(po.total)
        allowed = min(total * tol.total_pct / 100, tol.price_abs)  # stricter of pct vs abs, as in R12
        view["over_tolerance"] = from_str(po.billed_amount) - total > allowed
        linked = session.exec(select(Invoice).where(Invoice.po_id == po.id).order_by(Invoice.created_at)).all()
        view["invoices"] = [{
            "invoice_id": i.id, "run_id": i.run_id, "invoice_no": i.invoice_no, "subtotal": i.subtotal,
            "total": i.total, "status": i.status, "decision": i.decision, "billed": i.billed, "origin": i.origin,
            "invoice_date": i.invoice_date.isoformat() if i.invoice_date else None,
        } for i in linked]
        out.append(view)
    return out


@router.get("/policy")
def policy() -> dict[str, Any]:
    p = get_policy()
    return {
        "raw_yaml": raw_policy_text(),
        "policy": json.loads(p.model_dump_json()),
        "rules": [{"code": c, "name": n, "description": d, "severity": s} for c, n, d, s in CATALOGUE],
        "decision_map": [
            {"severity": "BLOCK", "decision": "REJECTED"},
            {"severity": "HOLD", "decision": "NEEDS_REVIEW"},
            {"severity": "WARN", "decision": "APPROVED_WITH_NOTE"},
            {"severity": "PASS / INFO", "decision": "APPROVED"},
        ],
    }


@router.get("/stats")
def stats(session: Session = Depends(get_session)) -> dict[str, Any]:
    """Counts, money and the touchless rate all follow one rule: each document once, at its current status
    (see outcomes.py). Run-level numbers (processing time, rules that fired) still count every run."""
    runs = session.exec(select(Run).where(Run.status == "completed")).all()
    docs = documents(session)
    by_outcome = Counter(d.outcome for d in docs)

    def value(pred: Callable[[Document], bool]) -> Decimal:
        return sum((from_str(d.run.total) for d in docs if pred(d)), ZERO)

    paid = ("approved", "approved_with_note")
    durations = [r.duration_ms for r in runs if r.duration_ms]
    rule_hits: Counter[str] = Counter()
    rule_meta: dict[str, tuple[str, str]] = {}
    run_ids = [r.id for r in runs]
    if run_ids:
        for rr in session.exec(select(RuleResultRow).where(col(RuleResultRow.run_id).in_(run_ids))).all():
            if rr.severity in ("WARN", "HOLD", "BLOCK"):
                key = f"{rr.code}|{rr.severity}"  # a HOLD and a NOTE from the same rule are different outcomes
                rule_hits[key] += 1
                rule_meta.setdefault(key, (rr.title, rr.severity))
    return {
        "total_runs": len(runs),  # every submission, retries included (run-level stats only)
        # one unit for every count below: the document (one PDF). The four outcomes always add up to it.
        "total_documents": len(docs),
        "processed": len(docs),
        **{o: by_outcome.get(o, 0) for o in OUTCOME_ORDER},  # approved, approved_with_note, needs_review, rejected
        "approved_by_reviewer": sum(1 for d in docs if d.outcome in paid and not d.auto_approved),
        "pending_review": by_outcome.get("needs_review", 0),  # the same number as the review queue
        "value_auto_approved": to_str(value(lambda d: d.auto_approved)),
        "value_reviewer_approved": to_str(value(lambda d: d.outcome in paid and not d.auto_approved)),
        "value_held": to_str(value(lambda d: d.outcome == "needs_review")),
        "value_blocked": to_str(value(lambda d: d.outcome == "rejected")),
        "avg_duration_ms": int(sum(durations) / len(durations)) if durations else 0,
        "touchless_rate": round(100 * sum(1 for d in docs if d.auto_approved) / len(docs), 1) if docs else 0.0,
        # every rule that stopped or flagged an invoice: most frequent first, then most severe
        "top_rules": [
            {"rule": f"{key.split('|')[0]} {rule_meta[key][0]}", "code": key.split("|")[0], "key": key,
             "title": rule_meta[key][0], "severity": rule_meta[key][1], "count": n}
            for key, n in sorted(rule_hits.items(), key=lambda kv: (-kv[1], -SEV_RANK[rule_meta[kv[0]][1]], kv[0]))
        ],
        "running": len(session.exec(select(Run).where(col(Run.status).in_(["queued", "running"]))).all()),
        "extractor": active_extractor_label(),
    }
