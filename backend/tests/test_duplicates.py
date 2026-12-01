from datetime import date
from decimal import Decimal

from sqlmodel import select

from app.models import Vendor
from app.pipeline.duplicates import check_duplicates
from app.pipeline.normalize import invoice_no_norm
from app.policy import get_policy
from app.schemas import NormInvoice, NormLine

P = get_policy()
LINES = [NormLine(idx=0, description="Freight Delhi-Mumbai FTL 32ft", qty=Decimal(3), unit_price=Decimal(28000),
                  amount=Decimal(84000)),
         NormLine(idx=1, description="Loading & unloading charges", qty=Decimal(3), unit_price=Decimal(1500),
                  amount=Decimal(4500))]


def _vid(session, code):
    return session.exec(select(Vendor).where(Vendor.code == code)).one().id


def _inv(no, total="104430.00", d=date(2026, 11, 20), lines=LINES):
    return NormInvoice(invoice_no=no, invoice_no_norm=invoice_no_norm(no), invoice_date=d, total=Decimal(total),
                       lines=lines)


def test_tier1_same_file(session):
    r = check_duplicates(session, _inv("NEW-1"), _vid(session, "DECCAN"), "history:INV-2041", P)
    assert r["tier"] == 1


def test_tier2_normalized_number(session):
    r = check_duplicates(session, _inv("INV2041-R"), _vid(session, "DECCAN"), "abc", P)
    assert r["is_duplicate"] and r["tier"] == 2


def test_tier3_renumbered_resend(session):
    r = check_duplicates(session, _inv("DL/26/7781", d=date(2026, 10, 30)), _vid(session, "DECCAN"), "abc", P)
    assert r["tier"] == 3 and r["score"] >= float(P.duplicates.fuzzy_block_score)


def test_not_duplicate_when_amount_differs(session):
    other = [NormLine(idx=0, description="Freight Delhi-Mumbai FTL 32ft", qty=Decimal(1), unit_price=Decimal(28000),
                      amount=Decimal(28000))]
    r = check_duplicates(session, _inv("DL-9", total="33040.00", lines=other), _vid(session, "DECCAN"), "abc", P)
    assert not r["is_duplicate"]


def test_other_vendor_same_number_is_not_duplicate(session):
    r = check_duplicates(session, _inv("INV-2041"), _vid(session, "APEX"), "abc", P)
    assert r["tier"] != 2
