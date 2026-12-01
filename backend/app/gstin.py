"""GSTIN format + checksum (mod-36 Luhn variant used by GSTN)."""
from __future__ import annotations

import re

CHARSET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
GSTIN_RE = re.compile(r"^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")


def checksum_char(first14: str) -> str:
    total = 0
    for i, ch in enumerate(first14.upper()):
        factor = 1 if i % 2 == 0 else 2
        p = CHARSET.index(ch) * factor
        total += p // 36 + p % 36
    return CHARSET[(36 - total % 36) % 36]


def clean(gstin: str | None) -> str | None:
    if not gstin:
        return None
    return re.sub(r"[^0-9A-Za-z]", "", gstin).upper() or None


def is_valid(gstin: str | None) -> bool:
    g = clean(gstin)
    if not g or not GSTIN_RE.match(g):
        return False
    return checksum_char(g[:14]) == g[14]


def explain_invalid(gstin: str | None) -> str:
    g = clean(gstin)
    if not g:
        return "no GSTIN printed"
    if len(g) != 15:
        return f"GSTIN '{g}' has {len(g)} characters (expected 15)"
    if not GSTIN_RE.match(g):
        return f"GSTIN '{g}' does not follow the state+PAN+entity+Z+check format"
    expected = checksum_char(g[:14])
    if expected != g[14]:
        return f"GSTIN '{g}' fails the checksum (last character should be '{expected}')"
    return "valid"


def make(state_code: str, pan: str, entity: str = "1") -> str:
    base = f"{state_code}{pan}{entity}Z".upper()
    return base + checksum_char(base)


def state_code(gstin: str | None) -> str | None:
    g = clean(gstin)
    return g[:2] if g and len(g) >= 2 and g[:2].isdigit() else None


STATE_NAMES = {
    "01": "Jammu & Kashmir", "03": "Punjab", "06": "Haryana", "07": "Delhi", "08": "Rajasthan", "09": "Uttar Pradesh",
    "19": "West Bengal", "24": "Gujarat", "27": "Maharashtra", "29": "Karnataka", "32": "Kerala", "33": "Tamil Nadu",
    "36": "Telangana",
}


def state_name(code: str | None) -> str:
    if not code:
        return "an unknown state"
    return f"{STATE_NAMES.get(code, 'state')} ({code})"
