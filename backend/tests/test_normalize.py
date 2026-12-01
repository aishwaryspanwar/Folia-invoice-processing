from datetime import date
from decimal import Decimal

import pytest

from app.money import fmt_inr, parse_amount
from app.pipeline.normalize import invoice_no_norm, normalize, parse_date, po_norm, vendor_key
from app.schemas import ExtractedInvoice, LineItem, TaxLine


@pytest.mark.parametrize("raw,expected", [
    ("INV-0042-R", "INV42"), ("INV2041-R", "INV2041"), ("INV-2041", "INV2041"), ("inv 2041/copy", "INV2041"),
    ("INV-2041-REV", "INV2041"), ("INV-2041 V2", "INV2041"), ("BSC/2026/0871", "BSC2026871"),
    ("INV-2041-R-DUP", "INV2041"), ("AOS/2026/1187", "AOS20261187"), (None, None),
])
def test_invoice_no_norm(raw, expected):
    assert invoice_no_norm(raw) == expected


def test_po_norm_variants_collapse():
    assert po_norm("PO-1042") == po_norm("PO/1042") == po_norm("po 01042") == po_norm("P.O. 1042") == "PO1042"


def test_vendor_key_strips_legal_suffixes():
    assert vendor_key("Apex Office Supplies Pvt. Ltd.") == vendor_key("APEX OFFICE SUPPLIES PRIVATE LIMITED")
    assert vendor_key("Smith & Co LLP") == "smith"


@pytest.mark.parametrize("raw", ["18/11/2026", "2026-11-18", "18-Nov-2026", "18 Nov 2026", "18.11.2026", "Nov 18, 2026"])
def test_parse_date(raw):
    assert parse_date(raw) == date(2026, 11, 18)


def test_parse_amount_is_decimal_exact():
    assert parse_amount("1,00,000.10") == Decimal("100000.10")
    assert parse_amount("Rs. 500") == Decimal("500")
    assert parse_amount("₹ 2,450.50") == Decimal("2450.50")
    assert parse_amount("(120.00)") == Decimal("-120.00")
    assert parse_amount("abc") is None
    assert isinstance(parse_amount("0.1"), Decimal)
    assert parse_amount("0.1") + parse_amount("0.2") == Decimal("0.3")  # would fail with float


def test_fmt_inr_indian_grouping():
    assert fmt_inr(Decimal("100000")) == "₹1,00,000.00"
    assert fmt_inr(Decimal("12345678.9")) == "₹1,23,45,678.90"
    assert fmt_inr(Decimal("999")) == "₹999.00"


def test_tax_inclusive_split():
    x = ExtractedInvoice(
        invoice_number="X1", total="71,366.40", subtotal=None, tax_inclusive=True,
        line_items=[LineItem(description="Hosting", qty="1", unit_price="47,766.40", amount="47,766.40"),
                    LineItem(description="Support", qty="1", unit_price="23,600.00", amount="23,600.00")],
        tax_lines=[TaxLine(type="IGST", rate="18", amount="10,886.40")],
    )
    n = normalize(x)
    assert n.lines[0].unit_price == Decimal("40480.00")
    assert n.lines[1].amount == Decimal("20000.00")
    assert n.subtotal == Decimal("60480.00")
    assert n.tax_total == Decimal("10886.40")


def test_subtotal_derived_when_not_printed():
    x = ExtractedInvoice(invoice_number="X", total="1180",
                         line_items=[LineItem(description="a", qty="2", unit_price="500", amount="1000")],
                         tax_lines=[TaxLine(type="IGST", rate="18%", amount="180")])
    n = normalize(x)
    assert n.subtotal == Decimal("1000") and n.tax_lines[0].rate == Decimal("18")
