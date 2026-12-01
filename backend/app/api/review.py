from __future__ import annotations

import json
from decimal import Decimal
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, col, select

from ..db import get_session
from ..models import Invoice, PurchaseOrder, Review, RuleResultRow, Run, Vendor
from ..money import from_str
from ..pipeline import billing
from ..pipeline.runner import Emitter

router = APIRouter(prefix="/api/review", tags=["review"])

ALLOWED = {
    "approve": {"needs_review"},
    "reject": {"needs_review"},
    "override": {"rejected", "needs_review"},
}


class ReviewIn(BaseModel):
    action: Literal["approve", "reject", "override"]
    reason: str = Field(..., min_length=5, max_length=1000)
    reviewer: str = Field("AP Manager", max_length=80)


@router.post("/{invoice_id}")
def act(invoice_id: int, body: ReviewIn, session: Session = Depends(get_session)) -> dict[str, Any]:
    inv = session.get(Invoice, invoice_id)
    if inv is None:
        raise HTTPException(404, "Invoice not found")
    reason = body.reason.strip()
    if len(reason) < 5:
        raise HTTPException(422, "A reason (at least 5 characters) is required")
    if inv.status not in ALLOWED[body.action]:
        raise HTTPException(409, f"Cannot {body.action} an invoice that is '{inv.status}'")
    prev = inv.status
    new_status = "rejected" if body.action == "reject" else "approved"
    bill: dict[str, Any] = {"applied": False}
    # one transaction: status + PO balance + review record + audit event
    inv.status = new_status
    session.add(inv)
    if new_status == "approved":
        bill = billing.apply_billing(session, inv)
    review = Review(invoice_id=invoice_id, run_id=inv.run_id, action=body.action, reason=reason,
                    reviewer=body.reviewer, previous_status=prev, new_status=new_status)
    session.add(review)
    session.commit()
    if inv.run_id:
        Emitter(session, inv.run_id).emit(
            "review", "review", f"{body.reviewer} chose {body.action.upper()}: {reason}",
            {"action": body.action, "reason": reason, "reviewer": body.reviewer, "previous_status": prev,
             "new_status": new_status, "billing": bill})
    return {"ok": True, "status": new_status, "billing": bill}


@router.get("/queue")
def queue(session: Session = Depends(get_session)) -> list[dict[str, Any]]:
    invs = session.exec(select(Invoice).where(Invoice.status == "needs_review")).all()
    run_ids = [i.run_id for i in invs if i.run_id]
    runs = {r.id: r for r in session.exec(select(Run).where(col(Run.id).in_(run_ids))).all()} if run_ids else {}
    rules: dict[int, list[RuleResultRow]] = {}
    if run_ids:
        for rr in session.exec(select(RuleResultRow).where(col(RuleResultRow.run_id).in_(run_ids))).all():
            rules.setdefault(rr.run_id, []).append(rr)
    out = []
    for i in invs:
        run = runs.get(i.run_id) if i.run_id else None
        rr = [r for r in rules.get(i.run_id or -1, []) if r.severity in ("HOLD", "BLOCK", "WARN")]
        fraud = any(json.loads(r.evidence_json or "{}").get("fraud_flag") for r in rr)
        amount = from_str(i.total)
        holds = sum(1 for r in rr if r.severity in ("HOLD", "BLOCK"))
        risk = (100 if fraud else 0) + holds * 10 + min(50, int(amount / Decimal(10000)))
        vendor = session.get(Vendor, i.vendor_id) if i.vendor_id else None
        po = session.get(PurchaseOrder, i.po_id) if i.po_id else None
        out.append({
            "invoice_id": i.id, "run_id": i.run_id, "invoice_no": i.invoice_no, "total": i.total,
            "vendor_name": vendor.name if vendor else (run.vendor_name if run else None),
            "po_number": po.po_number if po else None, "trust_level": run.trust_level if run else None,
            "summary": run.summary if run else None, "next_action": run.next_action if run else None,
            "fraud_flag": fraud, "risk_score": risk,
            "reasons": [{"code": r.code, "severity": r.severity, "title": r.title, "message": r.message} for r in rr],
            "created_at": i.created_at.isoformat(),
        })
    out.sort(key=lambda x: (-x["risk_score"], -from_str(x["total"])))
    return out
