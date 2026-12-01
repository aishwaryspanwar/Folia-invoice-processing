"""Money helpers. Money is always Decimal; never float."""
from __future__ import annotations

import re
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

ZERO = Decimal("0")
CENT = Decimal("0.01")

_STRIP = re.compile(r"(₹|rs\.?|inr|\s|,)", re.IGNORECASE)


def parse_amount(value: object) -> Decimal | None:
    """Parse a printed amount ("1,00,000.00", "Rs. 500", "(120.00)") into Decimal.

    Returns None when the value is missing or not a number. Floats are rejected on purpose:
    callers must hand us strings or Decimals so no binary rounding can sneak in.
    """
    if value is None:
        return None
    if isinstance(value, Decimal):
        return value
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return Decimal(value)
    if isinstance(value, float):
        # Defensive: go through repr so 0.1 stays "0.1", not 0.1000000000000000055...
        return Decimal(repr(value))
    s = str(value).strip()
    if not s:
        return None
    negative = s.startswith("(") and s.endswith(")")
    s = _STRIP.sub("", s.strip("()"))
    if s.endswith("-"):
        negative, s = True, s[:-1]
    if s.endswith("%"):
        s = s[:-1]
    if not re.fullmatch(r"-?\d+(\.\d+)?", s):
        return None
    try:
        d = Decimal(s)
    except InvalidOperation:
        return None
    return -d if negative else d


def q2(d: Decimal) -> Decimal:
    return d.quantize(CENT, rounding=ROUND_HALF_UP)


def to_str(d: Decimal | None) -> str | None:
    return None if d is None else str(q2(d))


def from_str(s: str | None) -> Decimal:
    return Decimal(s) if s not in (None, "") else ZERO


def indian_group(int_part: str) -> str:
    if len(int_part) <= 3:
        return int_part
    head, tail = int_part[:-3], int_part[-3:]
    groups: list[str] = []
    while len(head) > 2:
        groups.insert(0, head[-2:])
        head = head[:-2]
    if head:
        groups.insert(0, head)
    return ",".join(groups + [tail])


def fmt_inr(d: Decimal | None, symbol: str = "₹") -> str:
    """₹1,00,000.00 — Indian digit grouping."""
    if d is None:
        return "—"
    d = q2(d)
    sign = "-" if d < 0 else ""
    int_part, frac = f"{abs(d):.2f}".split(".")
    return f"{sign}{symbol}{indian_group(int_part)}.{frac}"


def pct(n: Decimal, base: Decimal) -> Decimal:
    if base == 0:
        return ZERO
    return (n / base * 100).quantize(CENT, rounding=ROUND_HALF_UP)
