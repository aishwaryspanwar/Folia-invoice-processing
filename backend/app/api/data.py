from __future__ import annotations

import json
from collections import Counter
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends
from sqlmodel import Session, col, select

from ..db import get_session
from ..models import Invoice, PurchaseOrder, Run, Vendor
from ..money import ZERO, from_str, to_str
from ..pipeline.extract.cache import active_extractor_label
from ..pipeline.po_match import po_view
from ..pipeline.rules import CATALOGUE
from ..pipeline.vendor import vendor_view
from ..policy import get_policy, raw_policy_text

router = APIRouter(prefix="/api", tags=["data"])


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
    runs = session.exec(select(Run).where(Run.status == "completed")).all()
    by_decision = Counter(r.decision for r in runs)
    inv_ids = [r.invoice_id for r in runs if r.invoice_id]
    invoices = {i.id: i for i in session.exec(select(Invoice).where(col(Invoice.id).in_(inv_ids))).all()} if inv_ids else {}

    def amt(r: Run) -> Decimal:
        return from_str(r.total)

    auto = sum((amt(r) for r in runs if r.decision in ("APPROVED", "APPROVED_WITH_NOTE")), ZERO)
    held = sum((amt(r) for r in runs if r.invoice_id and invoices.get(r.invoice_id)
                and invoices[r.invoice_id].status == "needs_review"), ZERO)
    blocked = sum((amt(r) for r in runs if r.decision == "REJECTED"), ZERO)
    durations = [r.duration_ms for r in runs if r.duration_ms]
    per_day: Counter[str] = Counter()
    per_day_dec: dict[str, Counter[str]] = {}
    for r in runs:
        day = r.started_at.date().isoformat()
        per_day[day] += 1
        per_day_dec.setdefault(day, Counter())[r.decision or "NONE"] += 1
    timeline = [{"date": d, "total": per_day[d], **dict(per_day_dec[d])} for d in sorted(per_day)][-14:]
    pending = session.exec(select(Invoice).where(Invoice.status == "needs_review")).all()
    rule_hits: Counter[str] = Counter()
    from ..models import RuleResultRow

    run_ids = [r.id for r in runs]
    if run_ids:
        for rr in session.exec(select(RuleResultRow).where(col(RuleResultRow.run_id).in_(run_ids))).all():
            if rr.severity in ("WARN", "HOLD", "BLOCK"):
                rule_hits[f"{rr.code} {rr.title}"] += 1
    return {
        "total_runs": len(runs),
        "approved": by_decision.get("APPROVED", 0),
        "approved_with_note": by_decision.get("APPROVED_WITH_NOTE", 0),
        "needs_review": by_decision.get("NEEDS_REVIEW", 0),
        "rejected": by_decision.get("REJECTED", 0),
        "pending_review": len(pending),
        "value_auto_approved": to_str(auto),
        "value_held": to_str(held),
        "value_blocked": to_str(blocked),
        "avg_duration_ms": int(sum(durations) / len(durations)) if durations else 0,
        "touchless_rate": round(100 * (by_decision.get("APPROVED", 0) + by_decision.get("APPROVED_WITH_NOTE", 0))
                                / len(runs), 1) if runs else 0.0,
        "timeline": timeline,
        "top_rules": [{"rule": k, "count": v} for k, v in rule_hits.most_common(6)],
        "running": len(session.exec(select(Run).where(col(Run.status).in_(["queued", "running"]))).all()),
        "extractor": active_extractor_label(),
    }
