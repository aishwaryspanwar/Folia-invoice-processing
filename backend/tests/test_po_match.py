from datetime import date
from decimal import Decimal

from sqlmodel import select

from app.models import Vendor
from app.pipeline.normalize import po_norm, vendor_key
from app.pipeline.po_match import match_po, pair_lines
from app.pipeline.vendor import resolve_vendor, vendor_view
from app.policy import get_policy
from app.schemas import NormInvoice, NormLine
from app.seed import VENDOR_BY_CODE

P = get_policy()


def _vendor(session, code):
    return vendor_view(session.exec(select(Vendor).where(Vendor.code == code)).one())


def _inv(lines, subtotal, ref=None, d=date(2026, 11, 19)):
    return NormInvoice(
        invoice_no="T", invoice_date=d, subtotal=Decimal(subtotal), po_reference=ref, po_reference_norm=po_norm(ref),
        lines=[NormLine(idx=i, description=dsc, qty=Decimal(q), unit_price=Decimal(u), amount=Decimal(q) * Decimal(u))
               for i, (dsc, q, u) in enumerate(lines)])


def test_explicit_reference_variants(session):
    v = _vendor(session, "BHARAT")
    for ref in ("PO-1042", "PO/1042", "po 1042", "1042"):
        m = match_po(session, _inv([("MS steel brackets 50mm", "10", "50")], "500", ref), v, P)
        assert m["match_type"] == "explicit" and m["po"]["po_number"] == "PO-1042", ref


def test_inferred_when_no_reference(session):
    v = _vendor(session, "FUSION")
    m = match_po(session, _inv([("Corrugated boxes 5-ply", "1500", "9"), ("Bubble wrap roll", "20", "850")], "30500"), v, P)
    assert m["match_type"] == "inferred" and m["po"]["po_number"] == "PO-5501"
    assert m["candidates"][0]["score"] - m["candidates"][1]["score"] >= float(P.po_match.ambiguity_margin)


def test_ambiguous_when_two_pos_fit_equally(session):
    from app.models import POLine, PurchaseOrder

    v = _vendor(session, "BHARAT")
    twin = PurchaseOrder(po_number="PO-1099", vendor_id=v["id"], total="100000.00", created_at=date(2026, 10, 15))
    session.add(twin)
    session.flush()
    session.add(POLine(po_id=twin.id, line_no=1, description="MS steel brackets 50mm", qty="2000", unit_price="50"))
    session.commit()
    m = match_po(session, _inv([("MS steel brackets 50mm", "100", "50")], "5000"), v, P)
    assert m["match_type"] == "ambiguous", m["candidates"]
    assert {c["po_number"] for c in m["candidates"][:2]} == {"PO-1042", "PO-1099"}


def test_reference_not_found_then_inferred(session):
    v = _vendor(session, "FUSION")
    m = match_po(session, _inv([("Stretch film roll 23 micron", "100", "420")], "42000", "PO-9999"), v, P)
    assert m["reference_found"] is False
    assert m["match_type"] == "inferred" and m["po"]["po_number"] == "PO-5502"


def test_closed_pos_are_not_candidates(session):
    v = _vendor(session, "APEX")
    m = match_po(session, _inv([("Toner cartridge HP 88A", "20", "1200")], "24000"), v, P)
    assert all(c["po_number"] != "PO-0950" for c in m["candidates"])


def test_line_pairing_and_bundled_header_mode():
    po_lines = [{"id": 1, "line_no": 1, "description": "A4 copier paper 75gsm (ream)", "unit_price": "245"},
                {"id": 2, "line_no": 2, "description": "Ergonomic office chair", "unit_price": "6500"}]
    invoice = _inv([("Office chair ergonomic", "4", "6500"), ("A4 copier paper ream 75gsm", "200", "245")], "75000")
    lm = pair_lines(invoice, po_lines)
    assert lm["mode"] == "line"
    assert {(p["inv_idx"], p["po_line_id"]) for p in lm["pairs"]} == {(0, 2), (1, 1)}
    bundled = _inv([("Supplies as per PO", "1", "75000")], "75000")
    assert pair_lines(bundled, po_lines)["mode"] == "header"


def test_vendor_resolution_gstin_then_name(session):
    r = resolve_vendor(session, NormInvoice(vendor_gstin=VENDOR_BY_CODE["APEX"]["gstin"]))
    assert r["method"] == "gstin"
    name = "APEX OFFICE SUPPLIES PRIVATE LIMITED"
    r = resolve_vendor(session, NormInvoice(vendor_name=name, vendor_name_key=vendor_key(name)))
    assert r["method"] == "name_fuzzy" and r["vendor"]["code"] == "APEX"
    r = resolve_vendor(session, NormInvoice(vendor_name="Totally New Vendor", vendor_name_key="totally new vendor"))
    assert r["resolved"] is False
