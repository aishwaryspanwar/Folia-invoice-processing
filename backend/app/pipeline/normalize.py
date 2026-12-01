"""Normalization: printed strings -> Decimals, canonical keys, tax-inclusive split, dates."""
from __future__ import annotations

import re
from datetime import date, datetime
from decimal import Decimal

from ..gstin import clean as clean_gstin
from ..money import ZERO, parse_amount, q2
from ..schemas import ExtractedInvoice, NormInvoice, NormLine, NormTax

_SUFFIX = re.compile(r"(?:(?<=\d)|[-/_. ]+)(REV|COPY|DUP|R|V\d{1,2})$")
_LEADING_ZEROS = re.compile(r"(?<![0-9])0+(?=[0-9])")
_NON_ALNUM = re.compile(r"[^A-Z0-9]")
_VENDOR_NOISE = {"pvt", "private", "ltd", "limited", "llp", "the", "co", "company", "and", "inc"}


def invoice_no_norm(raw: str | None) -> str | None:
    """'INV-0042-R' -> 'INV42'; 'inv 2041/copy' -> 'INV2041'.

    Strips revision/copy suffixes vendors add when re-sending, punctuation, and leading zeros
    inside numeric runs, so cosmetic variants of the same invoice collapse to one key.
    """
    if not raw:
        return None
    s = raw.strip().upper()
    prev = None
    while prev != s:  # strip stacked suffixes like "-R-COPY"
        prev = s
        s = _SUFFIX.sub("", s).rstrip("-/_. ")
    s = _LEADING_ZEROS.sub("", s)  # per segment, before separators disappear: BSC/2026/0871 -> BSC/2026/871
    s = _NON_ALNUM.sub("", s)
    return s or None


def po_norm(raw: str | None) -> str | None:
    if not raw:
        return None
    s = _NON_ALNUM.sub("", raw.upper())
    s = re.sub(r"^(PURCHASEORDER|PONO|PONUMBER|PO)", "PO", s)
    s = _LEADING_ZEROS.sub("", s)
    return s or None


def po_digits(raw: str | None) -> str | None:
    if not raw:
        return None
    d = re.sub(r"\D", "", raw).lstrip("0")
    return d or None


def vendor_key(name: str | None) -> str | None:
    if not name:
        return None
    s = name.lower().replace("&", " ")
    s = re.sub(r"[^a-z0-9 ]", " ", s)
    tokens = [t for t in s.split() if t not in _VENDOR_NOISE]
    return " ".join(tokens) or None


_DATE_FORMATS = [
    "%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%d %b %Y", "%d-%b-%Y", "%d %B %Y",
    "%d-%B-%Y", "%b %d, %Y", "%B %d, %Y", "%d/%m/%y", "%d-%b-%y", "%d %b, %Y", "%Y/%m/%d",
]


def parse_date(raw: str | None) -> date | None:
    if not raw:
        return None
    s = re.sub(r"\s+", " ", raw.strip().replace(",", ", ")).replace(" ,", ",")
    s = re.sub(r"(\d)(st|nd|rd|th)\b", r"\1", s)
    for candidate in {s, s.replace(", ", " "), raw.strip()}:
        for fmt in _DATE_FORMATS:
            try:
                return datetime.strptime(candidate, fmt).date()
            except ValueError:
                continue
    return None


def tax_type(raw: str | None) -> str:
    t = (raw or "").upper()
    for k in ("CGST", "SGST", "IGST", "UTGST"):
        if k in t:
            return "SGST" if k == "UTGST" else k
    return "OTHER"


def normalize(x: ExtractedInvoice) -> NormInvoice:
    notes: list[str] = []
    taxes = [
        NormTax(type=tax_type(t.type), rate=parse_amount(t.rate), amount=parse_amount(t.amount))
        for t in x.tax_lines
    ]
    tax_sum = sum((t.amount for t in taxes if t.amount is not None), ZERO) if taxes else None
    rate_sum = sum((t.rate for t in taxes if t.rate is not None), ZERO)
    inclusive = bool(x.tax_inclusive)
    total = parse_amount(x.total)
    printed_subtotal = parse_amount(x.subtotal)

    divisor = (1 + rate_sum / 100) if (inclusive and rate_sum > 0) else Decimal(1)
    lines: list[NormLine] = []
    for i, li in enumerate(x.line_items):
        qty = parse_amount(li.qty)
        unit = parse_amount(li.unit_price)
        amt = parse_amount(li.amount)
        if inclusive:
            lines.append(NormLine(
                idx=i, description=(li.description or "").strip(), qty=qty,
                unit_price=q2(unit / divisor) if unit is not None else None,
                amount=q2(amt / divisor) if amt is not None else None,
                gross_unit_price=unit, gross_amount=amt, hsn=li.hsn,
            ))
        else:
            lines.append(NormLine(
                idx=i, description=(li.description or "").strip(), qty=qty,
                unit_price=unit, amount=amt, gross_unit_price=unit, gross_amount=amt, hsn=li.hsn,
            ))
    if inclusive:
        notes.append(
            f"Prices printed inclusive of GST ({rate_sum}%); pre-tax values derived by dividing by {divisor}."
        )

    line_sum = sum((ln.amount for ln in lines if ln.amount is not None), ZERO) if lines else None
    if inclusive:
        if printed_subtotal is not None:
            subtotal = printed_subtotal
        elif total is not None and tax_sum is not None:
            subtotal = total - tax_sum
        elif total is not None:
            subtotal = q2(total / divisor)
        else:
            subtotal = line_sum
    else:
        if printed_subtotal is not None:
            subtotal = printed_subtotal
        elif line_sum is not None:
            subtotal = line_sum
            notes.append("Subtotal not printed; using sum of line amounts.")
        elif total is not None and tax_sum is not None:
            subtotal = total - tax_sum
        else:
            subtotal = None

    if tax_sum is None and total is not None and subtotal is not None:
        tax_sum = total - subtotal

    currency = (x.currency or "").strip().upper()
    if currency in {"RS", "RS.", "₹", "INR."}:
        currency = "INR"

    return NormInvoice(
        vendor_name=(x.vendor_name or None),
        vendor_name_key=vendor_key(x.vendor_name),
        vendor_gstin=clean_gstin(x.vendor_gstin),
        buyer_gstin=clean_gstin(x.buyer_gstin),
        invoice_no=(x.invoice_number or None),
        invoice_no_norm=invoice_no_norm(x.invoice_number),
        invoice_date=parse_date(x.invoice_date),
        due_date=parse_date(x.due_date),
        currency=currency or "INR",
        currency_printed=bool(currency),
        po_reference=x.po_reference or None,
        po_reference_norm=po_norm(x.po_reference),
        po_reference_source=(x.po_reference_source or ("explicit" if x.po_reference else "none")),
        lines=lines,
        subtotal=subtotal,
        tax_total=tax_sum,
        total=total,
        tax_lines=taxes,
        tax_inclusive=inclusive,
        bank_account=re.sub(r"\s", "", x.bank_account) if x.bank_account else None,
        ifsc=re.sub(r"\s", "", x.ifsc).upper() if x.ifsc else None,
        notes=notes,
    )
