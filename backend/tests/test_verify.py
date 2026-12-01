from app.pipeline.verify import verify
from app.policy import get_policy
from app.schemas import ExtractedInvoice, LineItem, TaxLine

P = get_policy()


def _inv(**kw):
    base = dict(vendor_name="Apex", vendor_gstin="07AABCA4521K1ZW", buyer_gstin=P.company.gstin, invoice_number="INV-9",
                invoice_date="2026-11-18", subtotal="1,000.00", total="1,180.00",
                line_items=[LineItem(description="Paper", qty="4", unit_price="250.00", amount="1,000.00")],
                tax_lines=[TaxLine(type="CGST", rate="9", amount="90.00"), TaxLine(type="SGST", rate="9", amount="90.00")])
    base.update(kw)
    return ExtractedInvoice(**base)


TEXT = "TAX INVOICE INV-9 GSTIN 07AABCA4521K1ZW Paper 4 250.00 1,000.00 Subtotal 1,000.00 Total 1,180.00"


def test_clean_digital_is_high_trust():
    v = verify(_inv(), TEXT, "digital", P)
    assert v["trust_level"] == "high", v["failed"]


def test_misread_line_amount_is_low_trust():
    v = verify(_inv(line_items=[LineItem(description="Paper", qty="4", unit_price="250.00", amount="1,500.00")]),
               TEXT, "digital", P)
    assert v["trust_level"] == "low"
    assert "line 1 amount" in v["arithmetic_issues"]


def test_hallucinated_total_fails_grounding():
    v = verify(_inv(total="1,190.00", tax_lines=[TaxLine(type="CGST", rate="9", amount="95.00"),
                                                 TaxLine(type="SGST", rate="9", amount="95.00")]), TEXT, "digital", P)
    assert "total" in v["grounding_failed"]
    assert v["trust_level"] == "low"


def test_grounding_needs_number_boundaries():
    # 180.00 must not be "found" inside 1180.00
    v = verify(_inv(total="180.00", subtotal=None, line_items=[], tax_lines=[]),
               "Total 1180.00 INV-9 07AABCA4521K1ZW", "digital", P)
    assert "total" in v["grounding_failed"]


def test_scanned_is_medium_at_best():
    v = verify(_inv(), "", "scanned", P)
    assert v["trust_level"] == "medium"
    assert v["grounding_performed"] is False


def test_missing_required_fields():
    v = verify(_inv(invoice_number=None, total=None), TEXT, "digital", P)
    assert set(v["missing_fields"]) == {"invoice number", "total"}
    assert v["trust_level"] == "low"
