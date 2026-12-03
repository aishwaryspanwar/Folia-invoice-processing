from __future__ import annotations

import json
from decimal import Decimal
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session, col, select, update

from ..db import get_session
from ..models import Invoice, PurchaseOrder, Review, RuleResultRow, Run, Vendor
from ..money import from_str
from ..pipeline import billing
from ..pipeline.runner import LEDGER_LOCK, Emitter
from ..pipeline.short import short_for, short_reason
from .runs import retry_blocker

router = APIRouter(prefix="/api/review", tags=["review"])

ALLOWED = {
    "approve": {"needs_review"},
    "reject": {"needs_review"},
    "override": {"rejected", "needs_review"},
}


PAST = {"approve": "approved", "reject": "rejected", "override": "overridden"}
STATUS_WORDS = {"needs_review": "waiting for review", "approved": "already approved",
                "approved_with_note": "already approved with a note", "rejected": "already rejected",
                "superseded": "replaced by a newer reading of the same file"}

REASON_MIN, REASON_MAX = 5, 1000


class ReviewIn(BaseModel):
    action: Literal["approve", "reject", "override"]
    reason: str = Field(..., max_length=20000)  # real limits checked below, with readable messages
    reviewer: str = Field("AP Manager", max_length=80)


def check_reason(raw: str) -> str:
    reason = " ".join(raw.split())  # collapse runs of whitespace: "a   b" is not a five-character reason
    if len(reason.replace(" ", "")) < REASON_MIN:
        raise HTTPException(422, f"Write a reason of at least {REASON_MIN} characters (spaces don't count)")
    if len(reason) > REASON_MAX:
        raise HTTPException(422, f"Keep the reason to {REASON_MAX:,} characters or fewer (it is {len(reason):,})")
    return reason


def approvable(inv: Invoice) -> bool:
    """Approving books the invoice against a PO balance: impossible without a read total and a matched PO."""
    return bool(inv.total) and inv.po_id is not None


@router.post("/{invoice_id}")
def act(invoice_id: int, body: ReviewIn, session: Session = Depends(get_session)) -> dict[str, Any]:
    reason = check_reason(body.reason)
    # Reviews read-check-write an invoice and a PO balance. The ledger lock serialises them with each other
    # and with pipeline runs, so two clicks, an approve racing a reject, or a run's reconcile step can never
    # see a balance that is about to change.
    with LEDGER_LOCK:
        return _act(session, invoice_id, body, reason)


def _act(session: Session, invoice_id: int, body: ReviewIn, reason: str) -> dict[str, Any]:
    session.expire_all()  # read the invoice as it is now, after any review that held the lock before us
    inv = session.get(Invoice, invoice_id)
    if inv is None:
        raise HTTPException(404, "Invoice not found")
    prev = inv.status
    if prev not in ALLOWED[body.action]:
        raise HTTPException(409, f"This invoice is {STATUS_WORDS.get(prev, prev)}, so it can't be {PAST[body.action]} now. "
                                 "Refresh to see its current state.")
    if body.action in ("approve", "override") and not approvable(inv):
        raise HTTPException(409, "This invoice was never fully read (no total or no matched PO), so it can't be "
                                 "approved. Re-try reading it, or reject it.")
    new_status = "rejected" if body.action == "reject" else "approved"
    # compare-and-set: the status moves only if it is still what we checked, so exactly one request wins
    # even without the lock (e.g. a second server process)
    moved = session.exec(update(Invoice).where(col(Invoice.id) == invoice_id, col(Invoice.status) == prev)
                         .values(status=new_status))
    if moved.rowcount != 1:
        session.rollback()
        raise HTTPException(409, "Someone else decided this invoice just now. Refresh to see its current state.")
    session.refresh(inv)
    bill: dict[str, Any] = {"applied": False}
    if new_status == "approved":
        bill = billing.apply_billing(session, inv)
    session.add(Review(invoice_id=invoice_id, run_id=inv.run_id, action=body.action, reason=reason,
                       reviewer=body.reviewer, previous_status=prev, new_status=new_status))
    if inv.run_id:
        Emitter(session, inv.run_id).emit(
            "review", "review", f"{body.reviewer} chose {body.action.upper()}: {reason}",
            {"action": body.action, "reason": reason, "reviewer": body.reviewer, "previous_status": prev,
             "new_status": new_status, "billing": bill}, commit=False)
    session.commit()  # one transaction: status + PO balance + review record + audit event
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
            "short_reason": short_reason(run.decision if run else "NEEDS_REVIEW", rr),
            # an unread invoice (extraction failed) gets Reject and Re-try reading, never Approve
            "unread": not i.total or any(r.code == "R00" and r.severity != "PASS" for r in rr),
            "can_approve": approvable(i),
            "can_retry": run is not None and retry_blocker(session, run) is None,
            "fraud_flag": fraud, "risk_score": risk,
            "reasons": [{"code": r.code, "severity": r.severity, "title": r.title, "short": short_for(r), "message": r.message}
                        for r in rr],
            "created_at": i.created_at.isoformat(),
        })
    out.sort(key=lambda x: (-x["risk_score"], -from_str(x["total"])))
    return out
