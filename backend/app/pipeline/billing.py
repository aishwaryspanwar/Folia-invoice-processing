"""PO balance updates. Called only when an invoice reaches an approved state, inside the caller's transaction."""
from __future__ import annotations

import json
from decimal import Decimal
from typing import Any

from sqlmodel import Session

from ..models import Invoice, POLine, PurchaseOrder
from ..money import from_str, q2, to_str


def apply_billing(session: Session, invoice: Invoice) -> dict[str, Any]:
    """Consume PO balance + line quantities for an approved invoice. Idempotent (invoice.billed guard).

    Does NOT commit: the caller commits together with the status change, so either both happen or neither.
    """
    if invoice.billed:
        return {"applied": False, "reason": "already billed"}
    if invoice.po_id is None:
        return {"applied": False, "reason": "no PO linked (non-PO invoice), so nothing to consume"}
    po = session.get(PurchaseOrder, invoice.po_id)
    if po is None:
        return {"applied": False, "reason": "PO not found"}
    amount = from_str(invoice.subtotal)
    before = from_str(po.total) - from_str(po.billed_amount)
    po.billed_amount = str(q2(from_str(po.billed_amount) + amount))
    session.add(po)
    line_updates = []
    for m in json.loads(invoice.line_matches_json or "[]"):
        if m.get("qty") in (None, ""):
            continue
        line = session.get(POLine, m["po_line_id"])
        if line is None:
            continue
        line.qty_billed = str(from_str(line.qty_billed) + Decimal(m["qty"]))
        session.add(line)
        line_updates.append({"line_no": line.line_no, "qty_billed": line.qty_billed, "qty": line.qty})
    invoice.billed = True
    session.add(invoice)
    after = from_str(po.total) - from_str(po.billed_amount)
    return {"applied": True, "po_number": po.po_number, "amount": to_str(amount),
            "remaining_before": to_str(before), "remaining_after": to_str(after), "lines": line_updates}
