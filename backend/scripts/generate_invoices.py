"""Generate the demo invoice PDFs (3 vendor layouts + 1 degraded scan), ground-truth extraction
fixtures (fixtures/extractions/<sha256>.json) and demo_invoices/manifest.json.

    python scripts/generate_invoices.py
"""
from __future__ import annotations

import json
import random
import sys
from decimal import Decimal
from pathlib import Path
from typing import Any

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from PIL import Image, ImageDraw, ImageFilter, ImageFont  # noqa: E402
from reportlab.lib import colors  # noqa: E402
from reportlab.lib.enums import TA_RIGHT  # noqa: E402
from reportlab.lib.pagesizes import A4  # noqa: E402
from reportlab.lib.styles import ParagraphStyle  # noqa: E402
from reportlab.lib.units import mm  # noqa: E402
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle  # noqa: E402

from app.money import indian_group, q2  # noqa: E402
from app.pipeline.ingest import sha256_file  # noqa: E402
from app.policy import load_policy  # noqa: E402
from app.seed import VENDOR_BY_CODE  # noqa: E402

DEMO_DIR = BACKEND / "demo_invoices"
FIX_DIR = BACKEND / "fixtures" / "extractions"
POLICY = load_policy()
BUYER = POLICY.company


def money(d: Decimal) -> str:
    d = q2(d)
    ip, fp = f"{d:.2f}".split(".")
    return f"{indian_group(ip)}.{fp}"


def qty_s(d: Decimal) -> str:
    return f"{d:,.0f}" if d == d.to_integral_value() else f"{d}"


# ------------------------------------------------------------------------------------------------
SCENARIOS: list[dict[str, Any]] = [
    dict(id="S1", title="Happy path", vendor="APEX", layout="modern", invoice_no="AOS/2026/1187",
         date="18/11/2026", iso="2026-11-18", due="18/12/2026", po="PO-1001", tax="intra",
         lines=[("A4 copier paper 75gsm (ream)", "200", "245", "4802"),
                ("Whiteboard markers (box of 10)", "50", "180", "9608"),
                ("Ergonomic office chair", "4", "6500", "9401")],
         expected="APPROVED", headline=False,
         description="Clean digital invoice, explicit PO, exact prices, correct CGST + SGST.",
         say="Baseline: every check passes, money moves with zero human touch, and the PO balance drops."),
    dict(id="S2", title="Tax-inclusive + small price change", vendor="CLOUD9", layout="tally",
         invoice_no="C9/INV/26-27/0456", date="20-Nov-2026", iso="2026-11-20", due="05-Dec-2026",
         po="PO/2207", tax="inter", inclusive=True,
         lines=[("Managed cloud hosting - monthly", "1", "40480", "998315"),
                ("24x7 support retainer - monthly", "1", "20000", "998316")],
         expected="APPROVED_WITH_NOTE", headline=False,
         description="Prices printed inclusive of IGST (total looks ~19% over PO); hosting rate +1.2% vs PO.",
         say="A naive tool sees 71k vs a 60k PO and panics. We split out the tax, find a 1.2% price bump inside tolerance, and pay with a note."),
    dict(id="S3", title="Split PO: part 1", vendor="BHARAT", layout="tally", invoice_no="BSC/2026/0871",
         date="10-Nov-2026", iso="2026-11-10", due="10-Dec-2026", po="PO-1042", tax="inter",
         lines=[("MS steel brackets 50mm", "1200", "50", "7308")],
         expected="APPROVED", headline=False,
         description="₹60,000.00 against a ₹1,00,000.00 PO. Approved, and the PO balance drops to ₹40,000.00.",
         say="First half of a split delivery. Watch the PO Ledger: ₹40,000.00 left."),
    dict(id="S4", title="Split PO: over-billing", vendor="BHARAT", layout="tally", invoice_no="BSC/2026/0912",
         date="21-Nov-2026", iso="2026-11-21", due="21-Dec-2026", po="PO-1042", tax="inter",
         lines=[("MS steel brackets 50mm", "1000", "50", "7308")],
         expected="NEEDS_REVIEW", headline=True,
         description="Second invoice bills ₹50,000.00 but only ₹40,000.00 (800 units) remain on the PO.",
         say="Each invoice alone looks fine. Only a system that remembers the first one catches the ₹10,000.00 over-bill."),
    dict(id="S5", title="Disguised duplicate", vendor="DECCAN", layout="classic", invoice_no="INV2041-R",
         date="20/11/2026", iso="2026-11-20", due="20/12/2026", po="PO-3310", tax="inter",
         lines=[("Freight Delhi-Mumbai FTL 32ft", "3", "28000", "996511"),
                ("Loading & unloading charges", "3", "1500", "996719")],
         expected="REJECTED", headline=True,
         description="Re-send of paid invoice INV-2041 as 'INV2041-R' with a new date; same lines and total.",
         say="Different number, different date, same invoice. Normalizing the number catches it before we pay twice."),
    dict(id="S6", title="Bank account changed", vendor="EVERGREEN", layout="modern", invoice_no="EFM/NOV/0412",
         date="24/11/2026", iso="2026-11-24", due="09/12/2026", po="PO-4120", tax="intra",
         lines=[("Housekeeping services - November 2026", "1", "120000", "998533"),
                ("Pest control - quarterly", "1", "15000", "998531")],
         bank=("918020045671234", "ICIC0004521", "ICICI Bank, Saket"),
         note="IMPORTANT: Please note our NEW bank account details below. Kindly update your records and remit to the new account.",
         expected="NEEDS_REVIEW", headline=True,
         description="Perfect PO match, but the invoice asks for payment to a new bank account.",
         say="Everything matches, which is exactly what a fraudster would make sure of. Changed bank details always go to a human, who calls the number on file."),
    dict(id="S7", title="Scanned, no PO, misread digit", vendor="FUSION", layout="scan", invoice_no="FPI/1123",
         date="19/11/2026", iso="2026-11-19", due="19/12/2026", po=None, tax="inter",
         lines=[("Corrugated boxes 5-ply 18x12x12", "1500", "9", "4819"),
                ("Bubble wrap roll 1m x 100m", "20", "850", "3920")],
         expected="NEEDS_REVIEW", headline=True,
         description="Rotated, noisy scan; no PO number; a smudged digit is misread (13,500 → 18,500).",
         say="The extractor misreads a smudged 3 as an 8. We don't trust it: the maths doesn't add up, so trust drops to LOW and a person checks. We still suggest the likely PO."),
    dict(id="S8", title="Wrong GST type", vendor="GREENLEAF", layout="modern", invoice_no="GC-0915",
         date="22/11/2026", iso="2026-11-22", due="07/12/2026", po="PO-6030", tax="inter_wrong",
         lines=[("Corporate lunch catering - per plate", "400", "350", "996334")],
         expected="NEEDS_REVIEW", headline=False,
         description="Delhi vendor billing a Delhi buyer but charging IGST instead of CGST + SGST.",
         say="Tax looks right in total, but it's the wrong kind, so we'd lose the input tax credit."),
    dict(id="S9", title="Unapproved vendor", vendor="HORIZON", layout="classic", invoice_no="HPS/26-27/0088",
         date="15/11/2026", iso="2026-11-15", due="15/12/2026", po="PO-7001", tax="inter",
         lines=[("Annual report printing - 120pp", "500", "260", "4911")],
         expected="REJECTED", headline=False,
         description="Vendor exists in the master but is not approved for payment.",
         say="Policy says no, automatically and with the reason on record."),
]


def compute(sc: dict[str, Any]) -> dict[str, Any]:
    v = VENDOR_BY_CODE[sc["vendor"]]
    inclusive = sc.get("inclusive", False)
    lines = []
    for desc, qty, unit, hsn in sc["lines"]:
        q, u = Decimal(qty), Decimal(unit)
        net = q2(q * u)
        lines.append(dict(desc=desc, qty=q, unit=u, net=net, hsn=hsn))
    subtotal = sum((ln["net"] for ln in lines), Decimal(0))
    if sc["tax"] == "intra":
        taxes = [("CGST", Decimal(9)), ("SGST", Decimal(9))]
    else:  # inter, or inter_wrong (IGST charged on an intra-state supply)
        taxes = [("IGST", Decimal(18))]
    tax_rows = [(t, r, q2(subtotal * r / 100)) for t, r in taxes]
    tax_total = sum((a for _, _, a in tax_rows), Decimal(0))
    total = subtotal + tax_total
    rate_sum = sum((r for _, r in taxes), Decimal(0))
    for ln in lines:
        ln["gross_unit"] = q2(ln["unit"] * (1 + rate_sum / 100))
        ln["gross"] = q2(ln["net"] * (1 + rate_sum / 100))
    bank = sc.get("bank") or (v["bank_account"], v["ifsc"], "")
    return dict(v=v, lines=lines, subtotal=subtotal, tax_rows=tax_rows, tax_total=tax_total, total=total,
                inclusive=inclusive, bank=bank)


def ground_truth(sc: dict[str, Any], c: dict[str, Any]) -> dict[str, Any]:
    v = c["v"]
    inclusive = c["inclusive"]
    gt: dict[str, Any] = {
        "vendor_name": v["name"], "vendor_gstin": v["gstin"], "vendor_address": v["address"],
        "buyer_gstin": BUYER.gstin, "invoice_number": sc["invoice_no"], "invoice_date": sc["iso"],
        "due_date": sc.get("due_iso") or _iso(sc["due"]), "currency": "INR",
        "po_reference": sc["po"], "po_reference_source": "explicit" if sc["po"] else "none",
        "line_items": [{
            "description": ln["desc"], "qty": qty_s(ln["qty"]),
            "unit_price": money(ln["gross_unit"] if inclusive else ln["unit"]),
            "amount": money(ln["gross"] if inclusive else ln["net"]), "hsn": ln["hsn"],
        } for ln in c["lines"]],
        "subtotal": money(c["subtotal"]),
        "tax_lines": [{"type": t, "rate": str(r), "amount": money(a)} for t, r, a in c["tax_rows"]],
        "tax_inclusive": inclusive,
        "total": money(c["total"]),
        "bank_account": c["bank"][0], "ifsc": c["bank"][1],
    }
    if sc["id"] == "S7":
        # Realistic OCR failure: the smudged '3' in 13,500.00 is read as an '8'.
        gt["line_items"][0]["amount"] = "18,500.00"
    return gt


def _iso(d: str) -> str:
    from app.pipeline.normalize import parse_date

    p = parse_date(d)
    assert p, d
    return p.isoformat()


# ------------------------------------------------------------------------------------------------
def _p(text: str, size: float = 9, bold: bool = False, color: Any = colors.black, align: int = 0,
       font: str = "Helvetica", leading: float | None = None) -> Paragraph:
    f = (font + "-Bold") if bold else font
    if font == "Courier" and bold:
        f = "Courier-Bold"
    return Paragraph(text, ParagraphStyle("x", fontName=f, fontSize=size, textColor=color, alignment=align,
                                          leading=leading or size * 1.25))


def layout_modern(sc: dict[str, Any], c: dict[str, Any], path: Path) -> None:
    v = c["v"]
    accent = colors.HexColor("#0f766e")
    doc = SimpleDocTemplate(str(path), pagesize=A4, leftMargin=18 * mm, rightMargin=18 * mm, topMargin=16 * mm,
                            bottomMargin=16 * mm, invariant=1, title=f"Invoice {sc['invoice_no']}")
    story: list[Any] = []
    head = Table([[
        [_p(v["name"], 17, True, accent), _p(v["address"], 8.5, color=colors.HexColor("#475569")),
         _p(f"GSTIN: {v['gstin']}  ·  {v['phone']}", 8.5, color=colors.HexColor("#475569"))],
        [_p("TAX INVOICE", 20, True, colors.HexColor("#0f172a"), TA_RIGHT),
         _p(f"Invoice No: <b>{sc['invoice_no']}</b>", 9.5, align=TA_RIGHT),
         _p(f"Invoice Date: {sc['date']}", 9.5, align=TA_RIGHT),
         _p(f"Due Date: {sc['due']}", 9.5, align=TA_RIGHT),
         _p(f"PO Number: <b>{sc['po']}</b>" if sc["po"] else "", 9.5, align=TA_RIGHT)],
    ]], colWidths=[100 * mm, 74 * mm])
    head.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP")]))
    story += [head, Spacer(1, 8 * mm)]
    bill = Table([[[_p("BILLED TO", 7.5, True, colors.HexColor("#64748b")), _p(BUYER.name, 10.5, True),
                    _p("Plot 9, Nehru Place, New Delhi 110019", 8.5), _p(f"GSTIN: {BUYER.gstin}", 8.5)]]],
                 colWidths=[174 * mm])
    bill.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#f1f5f9")),
                              ("LEFTPADDING", (0, 0), (-1, -1), 8), ("TOPPADDING", (0, 0), (-1, -1), 6),
                              ("BOTTOMPADDING", (0, 0), (-1, -1), 8)]))
    story += [bill, Spacer(1, 7 * mm)]
    rows = [["#", "Description", "HSN/SAC", "Qty", "Rate (INR)", "Amount (INR)"]]
    for i, ln in enumerate(c["lines"], 1):
        rows.append([str(i), ln["desc"], ln["hsn"], qty_s(ln["qty"]), money(ln["unit"]), money(ln["net"])])
    t = Table(rows, colWidths=[8 * mm, 76 * mm, 20 * mm, 16 * mm, 26 * mm, 28 * mm])
    t.setStyle(TableStyle([
        ("FONT", (0, 0), (-1, 0), "Helvetica-Bold", 8.5), ("FONT", (0, 1), (-1, -1), "Helvetica", 9),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white), ("BACKGROUND", (0, 0), (-1, 0), accent),
        ("ALIGN", (3, 0), (-1, -1), "RIGHT"), ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f8fafc")]),
        ("LINEBELOW", (0, -1), (-1, -1), 0.6, colors.HexColor("#cbd5e1")),
        ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story += [t, Spacer(1, 4 * mm)]
    tot = [["Subtotal", money(c["subtotal"])]]
    tot += [[f"{tt} @ {r}%", money(a)] for tt, r, a in c["tax_rows"]]
    tot += [["Total (INR)", money(c["total"])]]
    tt_ = Table(tot, colWidths=[40 * mm, 34 * mm], hAlign="RIGHT")
    tt_.setStyle(TableStyle([("ALIGN", (1, 0), (1, -1), "RIGHT"), ("FONT", (0, 0), (-1, -1), "Helvetica", 9.5),
                             ("FONT", (0, -1), (-1, -1), "Helvetica-Bold", 11),
                             ("LINEABOVE", (0, -1), (-1, -1), 1, accent), ("TOPPADDING", (0, -1), (-1, -1), 6)]))
    story += [tt_, Spacer(1, 10 * mm)]
    if sc.get("note"):
        story += [_p(sc["note"], 9, True, colors.HexColor("#b91c1c")), Spacer(1, 3 * mm)]
    b = c["bank"]
    story += [_p("PAYMENT DETAILS", 7.5, True, colors.HexColor("#64748b")),
              _p(f"Account Name: {v['name']}  ·  A/c No: {b[0]}  ·  IFSC: {b[1]}" + (f"  ·  {b[2]}" if b[2] else ""), 9),
              Spacer(1, 6 * mm),
              _p("Thank you for your business. This is a computer-generated invoice.", 8, color=colors.HexColor("#94a3b8"))]
    doc.build(story)


def layout_classic(sc: dict[str, Any], c: dict[str, Any], path: Path) -> None:
    v = c["v"]
    doc = SimpleDocTemplate(str(path), pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=14 * mm,
                            bottomMargin=14 * mm, invariant=1, title=f"Invoice {sc['invoice_no']}")
    W = 180 * mm
    grid = ("GRID", (0, 0), (-1, -1), 0.8, colors.black)
    story: list[Any] = [_p("TAX INVOICE", 15, True, align=1, font="Times"), Spacer(1, 3 * mm)]
    top = Table([
        [[_p(v["name"].upper(), 12, True, font="Times"), _p(v["address"], 8.5, font="Times"),
          _p(f"GSTIN/UIN: {v['gstin']}", 8.5, font="Times"), _p(f"Phone: {v['phone']}", 8.5, font="Times")],
         [_p(f"Invoice No.: <b>{sc['invoice_no']}</b>", 9, font="Times"), _p(f"Dated: {sc['date']}", 9, font="Times"),
          _p(f"Buyer's Order No.: {sc['po'] or '-'}", 9, font="Times"), _p(f"Payment Due: {sc['due']}", 9, font="Times")]],
        [[_p("Buyer (Bill to)", 8, font="Times"), _p(BUYER.name, 10, True, font="Times"),
          _p("Plot 9, Nehru Place, New Delhi 110019", 8.5, font="Times"),
          _p(f"GSTIN/UIN: {BUYER.gstin}   State Code: {BUYER.state_code}", 8.5, font="Times")],
         [_p("Terms of Delivery", 8, font="Times"), _p("As per purchase order", 9, font="Times")]],
    ], colWidths=[W * 0.58, W * 0.42])
    top.setStyle(TableStyle([grid, ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    story += [top]
    rows = [["Sl", "Description of Services / Goods", "HSN/SAC", "Qty", "Rate", "Amount"]]
    for i, ln in enumerate(c["lines"], 1):
        rows.append([str(i), ln["desc"], ln["hsn"], qty_s(ln["qty"]), money(ln["unit"]), money(ln["net"])])
    rows.append(["", "Taxable Value", "", "", "", money(c["subtotal"])])
    for tt, r, a in c["tax_rows"]:
        rows.append(["", f"Output {tt} @ {r}%", "", "", "", money(a)])
    rows.append(["", "GRAND TOTAL (INR)", "", "", "", money(c["total"])])
    t = Table(rows, colWidths=[10 * mm, 80 * mm, 22 * mm, 18 * mm, 22 * mm, 28 * mm])
    t.setStyle(TableStyle([grid, ("FONT", (0, 0), (-1, -1), "Times-Roman", 9.5), ("FONT", (0, 0), (-1, 0), "Times-Bold", 9.5),
                           ("FONT", (0, -1), (-1, -1), "Times-Bold", 10.5), ("ALIGN", (3, 0), (-1, -1), "RIGHT"),
                           ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#e5e7eb")),
                           ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5)]))
    story += [t]
    b = c["bank"]
    foot = Table([[[_p("Company's Bank Details", 8.5, True, font="Times"),
                    _p(f"A/c No.: {b[0]}", 9, font="Times"), _p(f"Branch & IFS Code: {b[1]}", 9, font="Times")],
                   [_p(f"for {v['name'].upper()}", 9, True, align=TA_RIGHT, font="Times"), Spacer(1, 12 * mm),
                    _p("Authorised Signatory", 8.5, align=TA_RIGHT, font="Times")]]],
                 colWidths=[W * 0.58, W * 0.42])
    foot.setStyle(TableStyle([grid, ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    story += [foot, Spacer(1, 3 * mm), _p("SUBJECT TO JURISDICTION. E. &amp; O.E.", 7.5, align=1, font="Times")]
    doc.build(story)


def layout_tally(sc: dict[str, Any], c: dict[str, Any], path: Path) -> None:
    v = c["v"]
    inclusive = c["inclusive"]
    doc = SimpleDocTemplate(str(path), pagesize=A4, leftMargin=12 * mm, rightMargin=12 * mm, topMargin=10 * mm,
                            bottomMargin=10 * mm, invariant=1, title=f"Invoice {sc['invoice_no']}")
    W = 186 * mm
    F = "Courier"
    box = ("BOX", (0, 0), (-1, -1), 0.7, colors.black)
    inner = ("INNERGRID", (0, 0), (-1, -1), 0.4, colors.black)
    story: list[Any] = [_p("Tax Invoice", 11, True, align=1, font=F),
                        _p("(ORIGINAL FOR RECIPIENT)", 7, align=TA_RIGHT, font=F)]
    hdr = Table([
        [[_p(v["name"], 9.5, True, font=F), _p(v["address"], 7, font=F), _p(f"GSTIN/UIN: {v['gstin']}", 7, font=F),
          _p(f"State Name : {'Karnataka' if v['state_code'] == '29' else 'Haryana'}, Code : {v['state_code']}", 7, font=F)],
         _p(f"Invoice No.<br/><b>{sc['invoice_no']}</b>", 7.5, font=F), _p(f"Dated<br/><b>{sc['date']}</b>", 7.5, font=F)],
        ["", _p(f"Buyer's Order No.<br/><b>{sc['po']}</b>", 7.5, font=F), _p(f"Mode/Terms of Payment<br/>Due {sc['due']}", 7.5, font=F)],
        [[_p("Buyer (Bill to)", 7, font=F), _p(BUYER.name, 8.5, True, font=F), _p("Plot 9, Nehru Place, New Delhi 110019", 7, font=F),
          _p(f"GSTIN/UIN : {BUYER.gstin}", 7, font=F), _p("State Name : Delhi, Code : 07", 7, font=F)],
         _p("Dispatch Doc No.<br/>-", 7.5, font=F), _p("Delivery Note Date<br/>-", 7.5, font=F)],
    ], colWidths=[W * 0.5, W * 0.25, W * 0.25])
    hdr.setStyle(TableStyle([box, inner, ("SPAN", (0, 0), (0, 1)), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                             ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]))
    story += [hdr]
    rate_hdr = "Rate\n(Incl. Tax)" if inclusive else "Rate"
    rows = [["Sl\nNo.", "Description of Goods/Services", "HSN/SAC", "Quantity", rate_hdr, "per", "Amount"]]
    for i, ln in enumerate(c["lines"], 1):
        unit = ln["gross_unit"] if inclusive else ln["unit"]
        amt = ln["gross"] if inclusive else ln["net"]
        rows.append([str(i), ln["desc"], ln["hsn"], qty_s(ln["qty"]) + " Nos", money(unit), "Nos", money(amt)])
    if inclusive:
        for tt, r, a in c["tax_rows"]:
            rows.append(["", f"  Included: {tt} @ {r}%", "", "", "", "", f"({money(a)})"])
        rows.append(["", "Total (Inclusive of GST)", "", "", "", "", "INR " + money(c["total"])])
    else:
        rows.append(["", "", "", "", "", "", money(c["subtotal"])])
        for tt, r, a in c["tax_rows"]:
            rows.append(["", f"  {tt} OUTPUT @ {r}%", "", "", f"{r} %", "", money(a)])
        rows.append(["", "Total", "", qty_s(sum((ln["qty"] for ln in c["lines"]), Decimal(0))) + " Nos", "", "",
                     "INR " + money(c["total"])])
    t = Table(rows, colWidths=[10 * mm, 66 * mm, 20 * mm, 24 * mm, 26 * mm, 12 * mm, 28 * mm])
    t.setStyle(TableStyle([box, ("LINEAFTER", (0, 0), (-2, -1), 0.4, colors.black),
                           ("LINEBELOW", (0, 0), (-1, 0), 0.4, colors.black),
                           ("LINEABOVE", (0, -1), (-1, -1), 0.4, colors.black),
                           ("FONT", (0, 0), (-1, -1), F, 7.5), ("FONT", (0, 0), (-1, 0), "Courier-Bold", 7),
                           ("FONT", (0, -1), (-1, -1), "Courier-Bold", 8), ("ALIGN", (3, 0), (-1, -1), "RIGHT"),
                           ("VALIGN", (0, 0), (-1, -1), "TOP"), ("TOPPADDING", (0, 0), (-1, -1), 2),
                           ("BOTTOMPADDING", (0, 0), (-1, -1), 2)]))
    story += [t]
    tax_tbl = [["HSN/SAC", "Taxable Value", "Tax Rate", "Tax Amount"]]
    for tt, r, a in c["tax_rows"]:
        tax_tbl.append([c["lines"][0]["hsn"], money(c["subtotal"]), f"{tt} {r}%", money(a)])
    tx = Table(tax_tbl, colWidths=[W * 0.25] * 4)
    tx.setStyle(TableStyle([box, inner, ("FONT", (0, 0), (-1, -1), F, 7), ("ALIGN", (1, 0), (-1, -1), "RIGHT")]))
    b = c["bank"]
    story += [_p("E. &amp; O.E.", 7, align=TA_RIGHT, font=F), tx, Spacer(1, 2 * mm),
              _p(f"Company's Bank Details  A/c No. : {b[0]}   Branch &amp; IFS Code : {b[1]}", 7, font=F),
              _p("Declaration: We declare that this invoice shows the actual price of the goods/services described "
                 "and that all particulars are true and correct.", 6.5, font=F),
              _p(f"for {v['name']}<br/><br/><br/>Authorised Signatory", 7.5, align=TA_RIGHT, font=F),
              _p("This is a Computer Generated Invoice", 6.5, align=1, font=F)]
    doc.build(story)


def _font(size: int, bold: bool = False) -> Any:
    candidates = (["arialbd.ttf", "DejaVuSans-Bold.ttf"] if bold else ["arial.ttf", "DejaVuSans.ttf"])
    for name in candidates:
        for base in ("", "C:/Windows/Fonts/", "/usr/share/fonts/truetype/dejavu/"):
            try:
                return ImageFont.truetype(base + name, size)
            except OSError:
                continue
    return ImageFont.load_default(size=size)


def layout_scan(sc: dict[str, Any], c: dict[str, Any], path: Path) -> None:
    """Render the invoice as an image, then degrade it like a phone/office scan. No text layer."""
    v = c["v"]
    rng = random.Random(7)
    Wp, Hp = 1240, 1754  # A4 @ 150 dpi
    img = Image.new("L", (Wp, Hp), 250)
    d = ImageDraw.Draw(img)
    ink = 30
    y = 90
    d.text((90, y), v["name"].upper(), font=_font(38, True), fill=ink)
    y += 52
    d.text((90, y), v["address"], font=_font(20), fill=ink)
    y += 30
    d.text((90, y), f"GSTIN: {v['gstin']}    Ph: {v['phone']}", font=_font(20), fill=ink)
    d.text((880, 92), "INVOICE", font=_font(44, True), fill=ink)
    y += 60
    d.line((90, y, Wp - 90, y), fill=ink, width=3)
    y += 24
    d.text((90, y), f"Invoice No: {sc['invoice_no']}", font=_font(24, True), fill=ink)
    d.text((760, y), f"Date: {sc['date']}", font=_font(24), fill=ink)
    y += 40
    d.text((90, y), f"To: {BUYER.name}, New Delhi", font=_font(22), fill=ink)
    y += 32
    d.text((90, y), f"GSTIN: {BUYER.gstin}", font=_font(22), fill=ink)
    d.text((760, y), f"Due: {sc['due']}", font=_font(22), fill=ink)
    y += 70
    cols = [90, 150, 640, 800, 960]
    heads = ["#", "Item", "Qty", "Rate", "Amount"]
    d.rectangle((80, y - 10, Wp - 80, y + 36), outline=ink, width=2)
    for x, h in zip(cols, heads):
        d.text((x, y), h, font=_font(24, True), fill=ink)
    y += 56
    amount_box = None
    for i, ln in enumerate(c["lines"], 1):
        d.text((cols[0], y), str(i), font=_font(23), fill=ink)
        d.text((cols[1], y), ln["desc"], font=_font(23), fill=ink)
        d.text((cols[2], y), qty_s(ln["qty"]), font=_font(23), fill=ink)
        d.text((cols[3], y), money(ln["unit"]), font=_font(23), fill=ink)
        amt = money(ln["net"])
        d.text((cols[4], y), amt, font=_font(23), fill=ink)
        if i == 1:
            # x-offset of the '3' in "13,500.00"
            amount_box = (cols[4] + int(_font(23).getlength(amt[:1])), y)
        y += 46
    d.line((80, y, Wp - 80, y), fill=ink, width=2)
    y += 26
    rows = [("Sub Total", money(c["subtotal"]))] + [(f"{t} @ {r}%", money(a)) for t, r, a in c["tax_rows"]] + \
        [("TOTAL (Rs.)", money(c["total"]))]
    for label, val in rows:
        bold = label.startswith("TOTAL")
        d.text((700, y), label, font=_font(25 if bold else 23, bold), fill=ink)
        d.text((960, y), val, font=_font(25 if bold else 23, bold), fill=ink)
        y += 42
    y += 60
    b = c["bank"]
    d.text((90, y), f"Bank: A/c {b[0]}  IFSC {b[1]}", font=_font(22), fill=ink)
    y += 34
    d.text((90, y), "Goods once sold will not be taken back. Subject to Bahadurgarh jurisdiction.", font=_font(18), fill=ink)
    d.text((900, y + 80), "Authorised Signatory", font=_font(20), fill=ink)
    # smudge over the '3' -> the extractor reads '8'
    if amount_box:
        sx, sy = amount_box
        for _ in range(140):
            px, py = sx + rng.randint(-2, 14), sy + rng.randint(2, 26)
            d.ellipse((px, py, px + rng.randint(2, 5), py + rng.randint(2, 5)), fill=rng.randint(40, 120))
    # stamp
    d.ellipse((860, 1350, 1080, 1520), outline=90, width=4)
    d.text((893, 1418), "FUSION PKG", font=_font(26, True), fill=90)

    img = img.rotate(-1.4, resample=Image.BICUBIC, expand=False, fillcolor=235)
    img = img.filter(ImageFilter.GaussianBlur(0.9))
    px = img.load()
    for _ in range(26000):
        x, y2 = rng.randrange(Wp), rng.randrange(Hp)
        px[x, y2] = max(0, min(255, px[x, y2] + rng.randint(-70, 40)))
    # uneven illumination
    shade = Image.linear_gradient("L").resize((Wp, Hp)).point(lambda p: 255 - p // 8)
    img = Image.composite(img, Image.new("L", (Wp, Hp), 200), shade)
    img = img.convert("RGB")
    tint = Image.new("RGB", (Wp, Hp), (246, 240, 226))
    img = Image.blend(img, tint, 0.12)
    img.save(str(path), "PDF", resolution=150.0)


LAYOUTS = {"modern": layout_modern, "classic": layout_classic, "tally": layout_tally, "scan": layout_scan}


def main() -> None:
    DEMO_DIR.mkdir(parents=True, exist_ok=True)
    FIX_DIR.mkdir(parents=True, exist_ok=True)
    for old in FIX_DIR.glob("*.json"):
        old.unlink()
    manifest = []
    for sc in SCENARIOS:
        c = compute(sc)
        slug = sc["title"].lower().replace(": ", "-").replace(" ", "-").replace(",", "").replace("+", "and")
        fname = f"{sc['id']}_{slug}.pdf"
        path = DEMO_DIR / fname
        LAYOUTS[sc["layout"]](sc, c, path)
        sha = sha256_file(path)
        gt = ground_truth(sc, c)
        gt["_meta"] = {"scenario": sc["id"], "file": fname,
                       "note": "Ground-truth extraction (offline fixture)."
                       + (" Line 1 amount deliberately misread (13,500.00 → 18,500.00) to model an OCR error on the smudged scan."
                          if sc["id"] == "S7" else "")}
        (FIX_DIR / f"{sha}.json").write_text(json.dumps(gt, indent=2, ensure_ascii=False), encoding="utf-8")
        manifest.append({
            "id": sc["id"], "title": sc["title"], "description": sc["description"], "file": fname,
            "sha256": sha, "vendor": c["v"]["name"], "layout": sc["layout"], "expected": sc["expected"],
            "headline": sc["headline"], "total": str(q2(c["total"])), "talk_track": sc["say"],
        })
        print(f"{sc['id']}  {fname:55s} {sc['expected']:20s} {sha[:12]}")
    (DEMO_DIR / "manifest.json").write_text(json.dumps({"scenarios": manifest}, indent=2, ensure_ascii=False),
                                            encoding="utf-8")
    print(f"wrote {len(manifest)} invoices + fixtures + manifest")


if __name__ == "__main__":
    main()
