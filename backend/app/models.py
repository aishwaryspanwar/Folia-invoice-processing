"""SQLModel tables. Money columns are TEXT holding exact decimal strings (never float)."""
from __future__ import annotations

from datetime import date, datetime, timezone

from sqlmodel import Field, SQLModel


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Vendor(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    code: str = Field(index=True, unique=True)
    name: str
    aliases_json: str = "[]"
    gstin: str = Field(index=True)
    state_code: str
    address: str = ""
    phone: str = ""
    bank_account: str
    ifsc: str
    approved: bool = True
    tolerance_override_pct: str | None = None


class PurchaseOrder(SQLModel, table=True):
    __tablename__ = "purchase_orders"
    id: int | None = Field(default=None, primary_key=True)
    po_number: str = Field(index=True, unique=True)
    vendor_id: int = Field(foreign_key="vendor.id", index=True)
    currency: str = "INR"
    total: str
    billed_amount: str = "0.00"
    status: str = "open"  # open | closed
    created_at: date
    description: str = ""


class POLine(SQLModel, table=True):
    __tablename__ = "po_lines"
    id: int | None = Field(default=None, primary_key=True)
    po_id: int = Field(foreign_key="purchase_orders.id", index=True)
    line_no: int
    description: str
    qty: str
    unit_price: str
    uom: str = "nos"
    qty_billed: str = "0"


class Invoice(SQLModel, table=True):
    # ids are never reused after a demo reset, so an old /runs/1 link can't open a different invoice
    __table_args__ = {"sqlite_autoincrement": True}
    id: int | None = Field(default=None, primary_key=True)
    run_id: int | None = Field(default=None, index=True)
    vendor_id: int | None = Field(default=None, index=True)
    po_id: int | None = Field(default=None, index=True)
    invoice_no: str | None = None
    invoice_no_norm: str | None = Field(default=None, index=True)
    invoice_date: date | None = None
    subtotal: str | None = None
    tax: str | None = None
    total: str | None = None
    file_hash: str | None = Field(default=None, index=True)
    decision: str | None = None  # system decision
    status: str = "pending"  # approved | approved_with_note | needs_review | rejected | paid
    bank_account: str | None = None
    lines_json: str = "[]"  # normalized lines (description, qty, unit_price, amount)
    line_matches_json: str = "[]"  # [{inv_idx, po_line_id, qty}]
    origin: str = "run"  # run | history
    billed: bool = False  # has this invoice consumed PO balance?
    created_at: datetime = Field(default_factory=utcnow)


class Run(SQLModel, table=True):
    # ids are never reused after a demo reset, so an old /runs/1 link can't open a different invoice
    __table_args__ = {"sqlite_autoincrement": True}
    id: int | None = Field(default=None, primary_key=True)
    file_name: str
    file_path: str
    file_hash: str | None = None
    source: str = "upload"  # upload | demo | suite
    scenario_id: str | None = None
    extractor_used: str | None = None
    doc_kind: str | None = None  # digital | scanned
    trust_level: str | None = None
    decision: str | None = None
    summary: str | None = None
    next_action: str | None = None
    status: str = "queued"  # queued | running | completed | failed
    vendor_name: str | None = None
    invoice_no: str | None = None
    total: str | None = None
    invoice_id: int | None = None
    retry_of: int | None = Field(default=None, index=True)  # the failed run this one re-reads ("Try reading again")
    started_at: datetime = Field(default_factory=utcnow)
    finished_at: datetime | None = None
    duration_ms: int | None = None


class RunEvent(SQLModel, table=True):
    __tablename__ = "run_events"
    id: int | None = Field(default=None, primary_key=True)
    run_id: int = Field(index=True)
    seq: int
    stage: str
    status: str  # run_started | stage_started | stage_completed | stage_failed | stage_skipped | run_completed | review
    detail: str = ""
    payload_json: str = "{}"
    ts: datetime = Field(default_factory=utcnow)


class RuleResultRow(SQLModel, table=True):
    __tablename__ = "rule_results"
    id: int | None = Field(default=None, primary_key=True)
    run_id: int = Field(index=True)
    code: str
    severity: str
    title: str
    message: str
    evidence_json: str = "{}"


class Review(SQLModel, table=True):
    id: int | None = Field(default=None, primary_key=True)
    invoice_id: int = Field(index=True)
    run_id: int | None = None
    action: str  # approve | reject | override
    reason: str
    reviewer: str = "AP Manager"
    previous_status: str = ""
    new_status: str = ""
    ts: datetime = Field(default_factory=utcnow)


class ExtractionCache(SQLModel, table=True):
    __tablename__ = "extraction_cache"
    file_hash: str = Field(primary_key=True)
    extractor: str
    payload_json: str
    created_at: datetime = Field(default_factory=utcnow)
