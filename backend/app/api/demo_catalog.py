from __future__ import annotations

import json
from typing import Any

from ..config import settings


def manifest() -> list[dict[str, Any]]:
    p = settings.demo_dir / "manifest.json"
    if not p.exists():
        return []
    return list(json.loads(p.read_text(encoding="utf-8"))["scenarios"])


def scenario_by_id(sid: str) -> dict[str, Any] | None:
    return next((s for s in manifest() if s["id"].upper() == sid.upper()), None)
