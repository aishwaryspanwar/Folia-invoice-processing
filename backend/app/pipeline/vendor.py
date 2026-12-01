"""Vendor resolution: GSTIN is the identity; fuzzy name is a fallback that earns a warning."""
from __future__ import annotations

import json
from typing import Any

from rapidfuzz import fuzz
from rapidfuzz.utils import default_process
from sqlmodel import Session, select

from ..models import Vendor
from ..schemas import NormInvoice
from .normalize import vendor_key

NAME_MATCH_THRESHOLD = 90


def vendor_view(v: Vendor) -> dict[str, Any]:
    return {
        "id": v.id, "code": v.code, "name": v.name, "gstin": v.gstin, "state_code": v.state_code,
        "address": v.address, "phone": v.phone, "bank_account": v.bank_account, "ifsc": v.ifsc,
        "approved": v.approved, "tolerance_override_pct": v.tolerance_override_pct,
        "aliases": json.loads(v.aliases_json or "[]"),
    }


def resolve_vendor(session: Session, inv: NormInvoice) -> dict[str, Any]:
    vendors = list(session.exec(select(Vendor)).all())
    if inv.vendor_gstin:
        for v in vendors:
            if v.gstin == inv.vendor_gstin:
                return {"resolved": True, "method": "gstin", "score": 100, "vendor": vendor_view(v),
                        "detail": f"Matched {v.name} by GSTIN {v.gstin}"}

    best: tuple[float, Vendor | None] = (0.0, None)
    key = inv.vendor_name_key
    if key:
        for v in vendors:
            names = [v.name, *json.loads(v.aliases_json or "[]")]
            score = max(fuzz.token_set_ratio(key, vendor_key(n) or "", processor=default_process) for n in names)
            if score > best[0]:
                best = (score, v)
    score, v = best
    if v is not None and score >= NAME_MATCH_THRESHOLD:
        return {
            "resolved": True, "method": "name_fuzzy", "score": round(score, 1), "vendor": vendor_view(v),
            "detail": f"Matched {v.name} by name only ({score:.0f}% similar)"
            + (f"; invoice GSTIN {inv.vendor_gstin} differs from master {v.gstin}" if inv.vendor_gstin else ""),
        }
    return {
        "resolved": False, "method": "none", "score": round(score, 1), "vendor": None,
        "closest": vendor_view(v) if v is not None else None,
        "detail": f"No vendor in the master matches '{inv.vendor_name or inv.vendor_gstin}'",
    }
