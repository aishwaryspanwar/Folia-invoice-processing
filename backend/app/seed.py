"""Demo master data: vendors, purchase orders, invoice history. Deterministic and idempotent."""
from __future__ import annotations

import json
from datetime import date
from decimal import Decimal
from typing import Any

from sqlmodel import Session, delete, select

from . import gstin as G
from .models import (
    Invoice,
    POLine,
    PurchaseOrder,
    Review,
    RuleResultRow,
    Run,
    RunEvent,
    Vendor,
)
from .money import q2
from .pipeline.normalize import invoice_no_norm

VENDORS: list[dict[str, Any]] = [
    dict(code="APEX", name="Apex Office Supplies Pvt Ltd", state_code="07", pan="AABCA4521K",
         aliases=["Apex Office Supplies", "Apex Office Supplies Private Limited"],
         address="14, Okhla Industrial Area Phase II, New Delhi 110020", phone="+91 11 4060 2211",
         bank_account="50100234567812", ifsc="HDFC0000123"),
    dict(code="BHARAT", name="Bharat Steel Components Ltd", state_code="06", pan="AACCB7781M",
         aliases=["Bharat Steel Components Limited", "Bharat Steel"],
         address="Plot 27, Sector 37, Gurugram, Haryana 122001", phone="+91 124 401 7788",
         bank_account="912020034455667", ifsc="UTIB0000456"),
    dict(code="CLOUD9", name="Cloudnine IT Services LLP", state_code="29", pan="AAKFC3390P",
         aliases=["Cloudnine IT Services", "Cloud Nine IT Services LLP"],
         address="3rd Floor, Prestige Tech Park, Bengaluru 560103", phone="+91 80 4718 9000",
         bank_account="000805012345", ifsc="ICIC0000008"),
    dict(code="DECCAN", name="Deccan Logistics Pvt Ltd", state_code="27", pan="AADCD6612Q",
         aliases=["Deccan Logistics Private Limited"],
         address="Unit 9, Bhiwandi Logistics Park, Thane, Maharashtra 421302", phone="+91 22 6150 3300",
         bank_account="39812345678", ifsc="SBIN0001234"),
    dict(code="EVERGREEN", name="Evergreen Facility Management Pvt Ltd", state_code="07", pan="AAECE2290R",
         aliases=["Evergreen Facility Management", "Evergreen FM"],
         address="B-44, Mohan Cooperative Industrial Estate, New Delhi 110044", phone="+91 11 4105 6600",
         bank_account="50200012345678", ifsc="HDFC0001234"),
    dict(code="FUSION", name="Fusion Packaging Industries", state_code="06", pan="AAFFF8834L",
         aliases=["Fusion Packaging"], tolerance_override_pct="1.0",
         address="Plot 112, HSIIDC Industrial Area, Bahadurgarh, Haryana 124507", phone="+91 1276 268 400",
         bank_account="1234567890123", ifsc="PUNB0123400"),
    dict(code="GREENLEAF", name="Greenleaf Catering Services", state_code="07", pan="AAGFG5571T",
         aliases=["Greenleaf Caterers"],
         address="22, Lajpat Nagar II, New Delhi 110024", phone="+91 11 2984 1100",
         bank_account="60123456789", ifsc="KKBK0000182"),
    dict(code="HORIZON", name="Horizon Print Solutions Pvt Ltd", state_code="27", pan="AAHCH9013B",
         aliases=["Horizon Print Solutions"], approved=False,
         address="Kamala Mills Compound, Lower Parel, Mumbai 400013", phone="+91 22 4030 9911",
         bank_account="0987654321", ifsc="BARB0LOWPAR"),
]

for _v in VENDORS:
    _v["gstin"] = G.make(_v["state_code"], _v["pan"])

VENDOR_BY_CODE = {v["code"]: v for v in VENDORS}

# (description, qty, unit_price, uom, qty_billed)
POS: list[dict[str, Any]] = [
    dict(po="PO-0950", vendor="APEX", created=date(2026, 8, 5), status="closed", desc="Printer consumables",
         lines=[("Toner cartridge HP 88A", "20", "1200", "nos", "20")]),
    dict(po="PO-1001", vendor="APEX", created=date(2026, 10, 28), desc="Office supplies Q4",
         lines=[("A4 copier paper 75gsm (ream)", "200", "245", "ream", "0"),
                ("Whiteboard markers (box of 10)", "50", "180", "box", "0"),
                ("Ergonomic office chair", "4", "6500", "nos", "0")]),
    dict(po="PO-1002", vendor="APEX", created=date(2026, 11, 2), desc="Desk accessories",
         lines=[("Desk organiser set", "30", "450", "set", "0"),
                ("Stapler heavy duty", "25", "320", "nos", "0")]),
    dict(po="PO-1042", vendor="BHARAT", created=date(2026, 10, 15), desc="Plant expansion — brackets",
         lines=[("MS steel brackets 50mm", "2000", "50", "nos", "0")]),
    dict(po="PO-1043", vendor="BHARAT", created=date(2026, 10, 20), desc="Anchor bolts",
         lines=[("Galvanised anchor bolts M12", "3000", "18", "nos", "0")]),
    dict(po="PO-2207", vendor="CLOUD9", created=date(2026, 11, 1), desc="Cloud hosting — November",
         lines=[("Managed cloud hosting - monthly", "1", "40000", "month", "0"),
                ("24x7 support retainer - monthly", "1", "20000", "month", "0")]),
    dict(po="PO-3310", vendor="DECCAN", created=date(2026, 10, 1), desc="Outbound freight Q4",
         lines=[("Freight Delhi-Mumbai FTL 32ft", "6", "28000", "trip", "3"),
                ("Loading & unloading charges", "6", "1500", "trip", "3")]),
    dict(po="PO-4120", vendor="EVERGREEN", created=date(2026, 10, 30), desc="Facility services — November",
         lines=[("Housekeeping services - November 2026", "1", "120000", "month", "0"),
                ("Pest control - quarterly", "1", "15000", "service", "0")]),
    dict(po="PO-5501", vendor="FUSION", created=date(2026, 11, 3), desc="Packaging material",
         lines=[("Corrugated boxes 5-ply 18x12x12", "1500", "9", "nos", "0"),
                ("Bubble wrap roll 1m x 100m", "20", "850", "roll", "0")]),
    dict(po="PO-5502", vendor="FUSION", created=date(2026, 11, 5), desc="Stretch film",
         lines=[("Stretch film roll 23 micron", "100", "420", "roll", "0")]),
    dict(po="PO-6030", vendor="GREENLEAF", created=date(2026, 11, 1), desc="Annual offsite catering",
         lines=[("Corporate lunch catering - per plate", "400", "350", "plate", "0")]),
    dict(po="PO-6031", vendor="GREENLEAF", created=date(2026, 10, 10), desc="Diwali hampers",
         lines=[("Diwali hamper boxes", "120", "1250", "box", "60")]),
    dict(po="PO-7001", vendor="HORIZON", created=date(2026, 9, 20), desc="Annual report printing",
         lines=[("Annual report printing - 120pp", "500", "260", "copy", "0")]),
]

HISTORY: list[dict[str, Any]] = [
    dict(vendor="DECCAN", po="PO-3310", invoice_no="INV-2041", date=date(2026, 10, 24), status="paid",
         subtotal="88500", tax="15930", total="104430",
         lines=[("Freight Delhi-Mumbai FTL 32ft", "3", "28000", "84000"),
                ("Loading & unloading charges", "3", "1500", "4500")]),
    dict(vendor="APEX", po="PO-0950", invoice_no="AOS/0310", date=date(2026, 8, 20), status="paid",
         subtotal="24000", tax="4320", total="28320",
         lines=[("Toner cartridge HP 88A", "20", "1200", "24000")]),
    dict(vendor="GREENLEAF", po="PO-6031", invoice_no="GC-0877", date=date(2026, 10, 25), status="approved",
         subtotal="75000", tax="13500", total="88500",
         lines=[("Diwali hamper boxes", "60", "1250", "75000")]),
]


def clear_all(session: Session) -> None:
    """Wipe operational + master data (keeps the extraction cache)."""
    for model in (RunEvent, RuleResultRow, Review, Invoice, Run, POLine, PurchaseOrder, Vendor):
        session.exec(delete(model))  # type: ignore[call-overload]
    session.commit()


def seed(session: Session) -> None:
    vendor_ids: dict[str, int] = {}
    for v in VENDORS:
        row = Vendor(
            code=v["code"], name=v["name"], aliases_json=json.dumps(v.get("aliases", [])),
            gstin=v["gstin"], state_code=v["state_code"], address=v["address"], phone=v["phone"],
            bank_account=v["bank_account"], ifsc=v["ifsc"], approved=v.get("approved", True),
            tolerance_override_pct=v.get("tolerance_override_pct"),
        )
        session.add(row)
        session.flush()
        assert row.id is not None
        vendor_ids[v["code"]] = row.id

    po_ids: dict[str, int] = {}
    for p in POS:
        total = sum((Decimal(q) * Decimal(u) for _, q, u, _, _ in p["lines"]), Decimal(0))
        billed = sum((Decimal(qb) * Decimal(u) for _, _, u, _, qb in p["lines"]), Decimal(0))
        po = PurchaseOrder(
            po_number=p["po"], vendor_id=vendor_ids[p["vendor"]], total=str(q2(total)),
            billed_amount=str(q2(billed)), status=p.get("status", "open"), created_at=p["created"],
            description=p.get("desc", ""),
        )
        session.add(po)
        session.flush()
        assert po.id is not None
        po_ids[p["po"]] = po.id
        for i, (desc, qty, unit, uom, qb) in enumerate(p["lines"], start=1):
            session.add(POLine(po_id=po.id, line_no=i, description=desc, qty=qty, unit_price=unit,
                               uom=uom, qty_billed=qb))

    for h in HISTORY:
        v = VENDOR_BY_CODE[h["vendor"]]
        session.add(Invoice(
            vendor_id=vendor_ids[h["vendor"]], po_id=po_ids[h["po"]], invoice_no=h["invoice_no"],
            invoice_no_norm=invoice_no_norm(h["invoice_no"]), invoice_date=h["date"],
            subtotal=str(q2(Decimal(h["subtotal"]))), tax=str(q2(Decimal(h["tax"]))),
            total=str(q2(Decimal(h["total"]))), file_hash=f"history:{h['invoice_no']}",
            decision="APPROVED", status=h["status"], bank_account=v["bank_account"],
            lines_json=json.dumps([
                {"description": d, "qty": q, "unit_price": u, "amount": a} for d, q, u, a in h["lines"]
            ]),
            origin="history", billed=True,
        ))
    session.commit()


def ensure_seeded(session: Session) -> bool:
    if session.exec(select(Vendor)).first() is None:
        seed(session)
        return True
    return False


def reset(session: Session) -> None:
    clear_all(session)
    seed(session)
