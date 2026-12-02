"""Where each invoice *document* stands now — the one rule the dashboard's counts, money and filters share.

A document is one PDF (by file hash): submitting the same file twice is still one invoice. Its outcome is the
best current status across its runs, after any reviewer decision: if any submission got paid, the document
was paid; a later duplicate rejection of it is the system doing its job, not a second invoice.
"""
from __future__ import annotations

from dataclasses import dataclass, field

from sqlmodel import Session, col, select

from ..models import Invoice, Run

# best first: a paid submission outranks a held one, which outranks a rejected one
OUTCOME_ORDER = ["approved", "approved_with_note", "needs_review", "rejected"]
DECISION_FOR = {"approved": "APPROVED", "approved_with_note": "APPROVED_WITH_NOTE",
                "needs_review": "NEEDS_REVIEW", "rejected": "REJECTED"}
AUTO_APPROVED = ("APPROVED", "APPROVED_WITH_NOTE")


@dataclass
class Document:
    key: str
    outcome: str  # one of OUTCOME_ORDER
    run: Run  # the run that represents the document (the one whose outcome won)
    run_ids: list[int] = field(default_factory=list)

    @property
    def auto_approved(self) -> bool:
        """Paid without a person: the winning run was approved by the rules, not by a reviewer."""
        return self.outcome in ("approved", "approved_with_note") and self.run.decision in AUTO_APPROVED


def run_outcome(run: Run, invoice: Invoice | None) -> str:
    if invoice is not None and invoice.status in OUTCOME_ORDER:
        return invoice.status
    return {"REJECTED": "rejected", "NEEDS_REVIEW": "needs_review",
            "APPROVED_WITH_NOTE": "approved_with_note"}.get(run.decision or "", "approved")


def documents(session: Session) -> list[Document]:
    runs = session.exec(select(Run).where(Run.status == "completed").order_by(col(Run.id))).all()
    inv_ids = [r.invoice_id for r in runs if r.invoice_id]
    invoices = {i.id: i for i in session.exec(select(Invoice).where(col(Invoice.id).in_(inv_ids))).all()} \
        if inv_ids else {}
    docs: dict[str, Document] = {}
    for r in runs:
        assert r.id is not None
        inv = invoices.get(r.invoice_id) if r.invoice_id else None
        if inv is not None and inv.status == "superseded":
            continue  # a failed reading that a retry replaced: the retry's run speaks for the document
        outcome = run_outcome(r, inv)
        key = r.file_hash or f"run:{r.id}"
        doc = docs.get(key)
        if doc is None:
            docs[key] = Document(key, outcome, r, [r.id])
            continue
        doc.run_ids.append(r.id)
        if OUTCOME_ORDER.index(outcome) < OUTCOME_ORDER.index(doc.outcome):
            doc.outcome, doc.run = outcome, r
    return list(docs.values())
