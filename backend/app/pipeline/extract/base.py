from __future__ import annotations

from pathlib import Path
from typing import Protocol

from ...schemas import ExtractedInvoice

EXTRACTION_PROMPT = """You are extracting data from a vendor invoice (India, GST) for an accounts-payable system.

Rules — follow exactly:
- Return null rather than guess. If a field is not printed, it is null.
- Copy numbers EXACTLY as printed (keep the digits; commas optional). Do NOT compute, total, or
  derive any value that is not printed on the document.
- One entry in line_items per printed line item, in printed order. Do not merge or split lines.
- tax_lines: one entry per printed tax line (CGST / SGST / IGST / OTHER) with its rate and amount.
- tax_inclusive = true only if the document states prices/total are inclusive of GST.
- po_reference: the purchase order number if printed. po_reference_source = "explicit" if it is in a
  labelled PO field, "implied" if only mentioned in free text, "none" if absent.
- invoice_date / due_date: ISO format YYYY-MM-DD if you can read the date unambiguously (Indian
  documents use DD/MM/YYYY), otherwise as printed.
- vendor_* fields describe the SELLER (who issued the invoice); buyer_gstin is the billed-to party.
- bank_account / ifsc: the seller's bank details if printed.
"""


class ExtractionError(Exception):
    pass


class ExtractorBusy(ExtractionError):
    """Every attempt hit a temporary condition (overload, rate limit, timeout). The file may be perfectly
    readable; trying again later is the right move."""


class Extractor(Protocol):
    name: str

    def available(self) -> bool: ...

    def extract(self, path: Path, file_hash: str) -> ExtractedInvoice: ...
