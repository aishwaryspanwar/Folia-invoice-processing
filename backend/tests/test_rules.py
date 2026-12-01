"""Each rule: a pass case and a fail case, as pure functions over a hand-built context."""
from datetime import date
from decimal import Decimal

from app.pipeline import rules as R
from app.pipeline.decide import decide
from app.policy import get_policy
from app.schemas import Decision, NormInvoice, NormLine, NormTax, RuleResult, Severity

P = get_policy()
VENDOR = {"id": 1, "name": "Apex Office Supplies Pvt Ltd", "gstin": "07AABCA4521K1ZW", "state_code": "07",
          "approved": True, "bank_account": "50100234567812", "ifsc": "HDFC0000123", "tolerance_override_pct": None}
PO = {"id": 10, "po_number": "PO-1001", "vendor_id": 1, "vendor_name": VENDOR["name"], "currency": "INR",
      "status": "open", "total": "84000.00", "billed_amount": "0.00", "remaining": "84000.00", "billed_invoices": []}


def inv(**kw):
    base = dict(vendor_name=VENDOR["name"], vendor_gstin=VENDOR["gstin"], buyer_gstin=P.company.gstin,
                invoice_no="X-1", invoice_no_norm="X1", invoice_date=date(2026, 11, 18), subtotal=Decimal("1000"),
                total=Decimal("1180"), tax_total=Decimal("180"),
                tax_lines=[NormTax(type="CGST", rate=Decimal(9), amount=Decimal(90)),
                           NormTax(type="SGST", rate=Decimal(9), amount=Decimal(90))],
                lines=[NormLine(idx=0, description="Paper", qty=Decimal(4), unit_price=Decimal(250),
                                amount=Decimal(1000))])
    base.update(kw)
    return NormInvoice(**base)


def ctx(**kw):
    c = R.RuleContext(
        policy=P, today=date(2026, 11, 27), inv=inv(),
        vendor_res={"resolved": True, "method": "gstin", "score": 100, "vendor": dict(VENDOR)},
        match={"match_type": "explicit", "po": dict(PO), "referenced": "PO-1001", "score": 1.0},
        verification={"missing_fields": [], "grounding_performed": True, "grounding_failed": [],
                      "checks": [{"group": "arithmetic", "passed": True, "name": "a", "detail": ""}]},
        dup={"is_duplicate": False, "tier": None, "score": 0.1, "match": None, "compared": 3},
    )
    for k, v in kw.items():
        setattr(c, k, v)
    return c


def sev(fn, c):
    return fn(c).severity


def _recon(status, variance="0", qty_ok=True, unmatched=()):
    return {"performed": True, "mode": "line", "price_tolerance_pct": "2.0", "tolerance_source": "policy default",
            "unmatched_invoice_lines": list(unmatched),
            "lines": [{"description": "Paper", "invoice_unit_price": "250", "po_unit_price": "245",
                       "variance_pct": variance, "price_status": status, "qty": "4",
                       "qty_remaining": "10" if qty_ok else "2", "qty_ordered": "10", "qty_ok": qty_ok}],
            "header": {"invoice_pretax": "1000.00", "po_total": "84000.00", "billed": "0.00", "remaining": "84000.00",
                       "tolerance_amount": "500.00", "tolerance_basis": "x", "allowed_max": "84500.00",
                       "over_by": "0.00", "within_balance": True, "within_tolerance": True, "prior_invoices": []}}


def test_r00():
    assert sev(R.r00_extraction, ctx()) == Severity.PASS
    assert sev(R.r00_extraction, ctx(extraction_ok=False)) == Severity.HOLD
    assert [r.code for r in R.run_rules(ctx(extraction_ok=False))] == ["R00"]


def test_r01():
    assert sev(R.r01_required, ctx()) == Severity.PASS
    assert sev(R.r01_required, ctx(verification={"missing_fields": ["total"]})) == Severity.HOLD


def test_r02():
    assert sev(R.r02_arithmetic, ctx()) == Severity.PASS
    bad = {"checks": [{"group": "arithmetic", "passed": False, "name": "x", "detail": "Line 1 off"}]}
    assert sev(R.r02_arithmetic, ctx(verification=bad)) == Severity.HOLD


def test_r03():
    assert sev(R.r03_grounding, ctx()) == Severity.PASS
    failed = {"grounding_performed": True, "grounding_failed": ["total"]}
    assert sev(R.r03_grounding, ctx(verification=failed)) == Severity.HOLD
    assert sev(R.r03_grounding, ctx(doc_kind="scanned", verification={"grounding_performed": False})) == Severity.WARN


def test_r04():
    assert sev(R.r04_vendor, ctx()) == Severity.PASS
    assert sev(R.r04_vendor, ctx(vendor_res={"resolved": False, "closest": None})) == Severity.HOLD
    unapproved = {"resolved": True, "method": "gstin", "vendor": {**VENDOR, "approved": False}}
    assert sev(R.r04_vendor, ctx(vendor_res=unapproved)) == Severity.BLOCK
    by_name = {"resolved": True, "method": "name_fuzzy", "score": 93, "vendor": VENDOR}
    assert sev(R.r04_vendor, ctx(vendor_res=by_name)) == Severity.WARN


def test_r05():
    assert sev(R.r05_gstin, ctx()) == Severity.PASS
    assert sev(R.r05_gstin, ctx(inv=inv(vendor_gstin="07AABCA4521K1ZX"))) == Severity.HOLD
    assert sev(R.r05_gstin, ctx(inv=inv(buyer_gstin="27AAPFU0939F1ZV"))) == Severity.HOLD
    assert sev(R.r05_gstin, ctx(inv=inv(vendor_gstin=None))) == Severity.HOLD


def test_r06():
    assert sev(R.r06_bank, ctx()) == Severity.PASS
    assert sev(R.r06_bank, ctx(inv=inv(bank_account="50100234567812", ifsc="HDFC0000123"))) == Severity.PASS
    r = R.r06_bank(ctx(inv=inv(bank_account="999", ifsc="ICIC0000001")))
    assert r.severity == Severity.HOLD and r.evidence["fraud_flag"]


def test_r07():
    assert sev(R.r07_po_match, ctx()) == Severity.PASS
    for mt in ("inferred", "ambiguous"):
        m = {"match_type": mt, "po": PO, "score": 0.8, "candidates": []}
        assert sev(R.r07_po_match, ctx(match=m)) == Severity.HOLD
    assert sev(R.r07_po_match, ctx(match={"match_type": "none", "po": None, "candidates": []})) == Severity.HOLD


def test_r08():
    assert sev(R.r08_po_vendor, ctx()) == Severity.PASS
    other = {"match_type": "explicit", "po": {**PO, "vendor_id": 2, "vendor_name": "Other"}}
    assert sev(R.r08_po_vendor, ctx(match=other)) == Severity.BLOCK


def test_r09():
    assert sev(R.r09_po_open, ctx()) == Severity.PASS
    assert sev(R.r09_po_open, ctx(match={"po": {**PO, "status": "closed"}})) == Severity.BLOCK
    full = {"po": {**PO, "remaining": "0.00", "billed_amount": "84000.00"}}
    assert sev(R.r09_po_open, ctx(match=full)) == Severity.BLOCK


def test_r10():
    assert sev(R.r10_price, ctx(recon=_recon("exact"))) == Severity.PASS
    assert sev(R.r10_price, ctx(recon=_recon("within", "1.2"))) == Severity.WARN
    assert sev(R.r10_price, ctx(recon=_recon("over", "5"))) == Severity.HOLD
    extra = _recon("exact", unmatched=[{"description": "Extra", "amount": "10"}])
    assert sev(R.r10_price, ctx(recon=extra)) == Severity.HOLD


def test_r11():
    assert sev(R.r11_qty, ctx(recon=_recon("exact"))) == Severity.PASS
    assert sev(R.r11_qty, ctx(recon=_recon("exact", qty_ok=False))) == Severity.HOLD


def test_r12():
    assert sev(R.r12_balance, ctx(recon=_recon("exact"))) == Severity.PASS
    rc = _recon("exact")
    rc["header"].update(within_balance=False, within_tolerance=True, over_by="300.00")
    assert sev(R.r12_balance, ctx(recon=rc)) == Severity.WARN
    rc["header"].update(within_tolerance=False, over_by="10000.00", remaining="40000.00", invoice_pretax="50000.00")
    r = R.r12_balance(ctx(recon=rc))
    assert r.severity == Severity.HOLD and "₹40,000.00 remaining" in r.message


def test_r13():
    assert sev(R.r13_duplicate, ctx()) == Severity.PASS
    m = {"invoice_no": "INV-2041", "status": "paid", "invoice_date": "2026-10-24", "total": "104430.00"}
    for tier in (1, 2):
        d = {"is_duplicate": True, "tier": tier, "score": 1.0, "match": m}
        assert sev(R.r13_duplicate, ctx(dup=d)) == Severity.BLOCK
    assert sev(R.r13_duplicate, ctx(dup={"is_duplicate": True, "tier": 3, "score": 0.93, "match": m})) == Severity.BLOCK
    assert sev(R.r13_duplicate, ctx(dup={"is_duplicate": True, "tier": 3, "score": 0.80, "match": m})) == Severity.HOLD


def test_r14():
    assert sev(R.r14_gst_type, ctx()) == Severity.PASS
    igst = [NormTax(type="IGST", rate=Decimal(18), amount=Decimal(180))]
    assert sev(R.r14_gst_type, ctx(inv=inv(tax_lines=igst))) == Severity.HOLD
    inter_vendor = {"resolved": True, "method": "gstin", "vendor": {**VENDOR, "state_code": "29"}}
    assert sev(R.r14_gst_type, ctx(inv=inv(tax_lines=igst), vendor_res=inter_vendor)) == Severity.PASS
    assert sev(R.r14_gst_type, ctx(vendor_res=inter_vendor)) == Severity.HOLD


def test_r15():
    assert sev(R.r15_dates, ctx()) == Severity.PASS
    assert sev(R.r15_dates, ctx(inv=inv(invoice_date=date(2026, 12, 15)))) == Severity.WARN
    assert sev(R.r15_dates, ctx(inv=inv(invoice_date=date(2026, 1, 1)))) == Severity.WARN


def test_r16():
    assert sev(R.r16_currency, ctx()) == Severity.PASS
    assert sev(R.r16_currency, ctx(inv=inv(currency="USD", currency_printed=True))) == Severity.HOLD


def test_decision_mapping():
    def mk(s):
        return RuleResult(code="X", severity=s, title="", message="")

    assert decide([mk(Severity.PASS), mk(Severity.INFO)]) == Decision.APPROVED
    assert decide([mk(Severity.PASS), mk(Severity.WARN)]) == Decision.APPROVED_WITH_NOTE
    assert decide([mk(Severity.WARN), mk(Severity.HOLD)]) == Decision.NEEDS_REVIEW
    assert decide([mk(Severity.HOLD), mk(Severity.BLOCK)]) == Decision.REJECTED


def test_happy_context_approves():
    results = R.run_rules(ctx(recon=_recon("exact")))
    assert len(results) == 17
    assert decide(results) == Decision.APPROVED, [r for r in results if r.severity not in (Severity.PASS, Severity.INFO)]
