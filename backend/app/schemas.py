"""Pydantic contracts.

`ExtractedInvoice` is what an extractor returns. Amounts are *strings exactly as printed*:
the LLM copies, it does not compute, and we parse to Decimal ourselves. Everything is nullable —
"return null rather than guess" is part of the contract.
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field


class TaxLine(BaseModel):
    type: str | None = Field(None, description="One of CGST, SGST, IGST, OTHER")
    rate: str | None = Field(None, description="Rate in percent as printed, e.g. '9' or '18%'")
    amount: str | None = Field(None, description="Tax amount exactly as printed")


class LineItem(BaseModel):
    description: str | None = None
    qty: str | None = Field(None, description="Quantity exactly as printed")
    unit_price: str | None = Field(None, description="Unit price/rate exactly as printed")
    amount: str | None = Field(None, description="Line amount exactly as printed")
    hsn: str | None = Field(None, description="HSN/SAC code if printed")


class ExtractedInvoice(BaseModel):
    vendor_name: str | None = None
    vendor_gstin: str | None = None
    vendor_address: str | None = None
    buyer_gstin: str | None = None
    invoice_number: str | None = None
    invoice_date: str | None = Field(None, description="As printed, or ISO YYYY-MM-DD")
    due_date: str | None = None
    currency: str | None = Field(None, description="ISO code, e.g. INR")
    po_reference: str | None = Field(None, description="Purchase order number if printed")
    po_reference_source: str | None = Field(
        None, description="explicit (labelled PO field), implied (mentioned in text), or none"
    )
    line_items: list[LineItem] = Field(default_factory=list)
    subtotal: str | None = Field(None, description="Pre-tax subtotal exactly as printed, else null")
    tax_lines: list[TaxLine] = Field(default_factory=list)
    tax_inclusive: bool | None = Field(
        None, description="True if line prices/total are stated inclusive of GST"
    )
    total: str | None = Field(None, description="Grand total payable exactly as printed")
    bank_account: str | None = None
    ifsc: str | None = None


class Severity(str, Enum):
    PASS = "PASS"
    INFO = "INFO"
    WARN = "WARN"
    HOLD = "HOLD"
    BLOCK = "BLOCK"


SEVERITY_RANK = {Severity.PASS: 0, Severity.INFO: 1, Severity.WARN: 2, Severity.HOLD: 3, Severity.BLOCK: 4}


class Decision(str, Enum):
    APPROVED = "APPROVED"
    APPROVED_WITH_NOTE = "APPROVED_WITH_NOTE"
    NEEDS_REVIEW = "NEEDS_REVIEW"
    REJECTED = "REJECTED"


class RuleResult(BaseModel):
    code: str
    severity: Severity
    title: str
    message: str
    evidence: dict[str, Any] = Field(default_factory=dict)


class NormLine(BaseModel):
    idx: int
    description: str
    qty: Decimal | None = None
    unit_price: Decimal | None = None  # pre-tax
    amount: Decimal | None = None  # pre-tax
    gross_unit_price: Decimal | None = None
    gross_amount: Decimal | None = None
    hsn: str | None = None


class NormTax(BaseModel):
    type: str
    rate: Decimal | None = None
    amount: Decimal | None = None


class NormInvoice(BaseModel):
    vendor_name: str | None = None
    vendor_name_key: str | None = None
    vendor_gstin: str | None = None
    buyer_gstin: str | None = None
    invoice_no: str | None = None
    invoice_no_norm: str | None = None
    invoice_date: date | None = None
    due_date: date | None = None
    currency: str = "INR"
    currency_printed: bool = False
    po_reference: str | None = None
    po_reference_norm: str | None = None
    po_reference_source: str = "none"
    lines: list[NormLine] = Field(default_factory=list)
    subtotal: Decimal | None = None  # pre-tax
    tax_total: Decimal | None = None
    total: Decimal | None = None  # payable, tax included
    tax_lines: list[NormTax] = Field(default_factory=list)
    tax_inclusive: bool = False
    bank_account: str | None = None
    ifsc: str | None = None
    notes: list[str] = Field(default_factory=list)
