"""(Re)seed vendors, purchase orders and invoice history. Wipes runs; keeps the extraction cache.

    python scripts/seed_data.py
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from sqlmodel import Session, select  # noqa: E402

from app.db import engine, init_db  # noqa: E402
from app.models import Invoice, PurchaseOrder, Vendor  # noqa: E402
from app.seed import reset  # noqa: E402

if __name__ == "__main__":
    init_db()
    with Session(engine) as s:
        reset(s)
        print(f"vendors={len(s.exec(select(Vendor)).all())} "
              f"pos={len(s.exec(select(PurchaseOrder)).all())} "
              f"history_invoices={len(s.exec(select(Invoice)).all())}")
