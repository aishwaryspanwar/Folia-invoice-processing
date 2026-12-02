"""Demo controls: reset, scenario catalogue, and the scenario suite (S1→S9 in order, expected vs actual)."""
from __future__ import annotations

import asyncio
import threading
import uuid
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session, select

from ..config import settings
from ..db import engine, get_session
from ..models import RuleResultRow, Run
from ..pipeline.extract.cache import active_extractor_label
from ..pipeline.runner import LEDGER_LOCK, run_pipeline
from ..pipeline.short import short_reason
from ..seed import reset
from .demo_catalog import manifest
from .runs import create_run, keep_task

router = APIRouter(prefix="/api/demo", tags=["demo"])

_SUITES: dict[str, dict[str, Any]] = {}
_SUITE_LOCK = threading.Lock()
SUITE_STAGE_DELAY_MS = 60
RESET_WAIT_S = 15  # long enough for one in-flight run to finish at demo pace


def _suite_busy() -> bool:
    return any(s["status"] in ("queued", "running") for s in _SUITES.values())


@router.post("/reset")
def reset_demo(session: Session = Depends(get_session)) -> dict[str, Any]:
    if _suite_busy():
        raise HTTPException(409, "The scenario suite is running. Wait for it to finish, then reset")
    # wait for an in-flight run: wiping its rows mid-pipeline would leave it writing to deleted records,
    # and (PO ids restart on re-seed) it could bill a freshly seeded PO
    if not LEDGER_LOCK.acquire(timeout=RESET_WAIT_S):
        raise HTTPException(409, "An invoice is still being processed. Try the reset again in a moment")
    try:
        reset(session)
    finally:
        LEDGER_LOCK.release()
    _SUITES.clear()  # suite results point at runs that no longer exist
    return {"ok": True}


@router.get("/invoices")
def demo_invoices() -> list[dict[str, Any]]:
    return manifest()


def _run_suite(suite_id: str) -> None:
    suite = _SUITES[suite_id]
    with _SUITE_LOCK:
        with LEDGER_LOCK, Session(engine) as s:
            reset(s)
        suite["status"] = "running"
        for row in suite["rows"]:
            with Session(engine) as s:
                run = create_run(s, row["file"], settings.demo_dir / row["file"], "suite", row["id"])
                run_id = run.id
            assert run_id is not None
            row["run_id"] = run_id
            row["status"] = "running"
            try:
                actual = run_pipeline(run_id, SUITE_STAGE_DELAY_MS)
            except Exception as exc:  # pragma: no cover
                actual = f"ERROR: {exc}"
            with Session(engine) as s:
                r = s.get(Run, run_id)
                row["summary"] = r.summary if r else None
                rules = s.exec(select(RuleResultRow).where(RuleResultRow.run_id == run_id)).all()
                row["short_reason"] = short_reason(r.decision if r else None, rules)
                row["duration_ms"] = r.duration_ms if r else None
            row["actual"] = actual
            row["passed"] = actual == row["expected"]
            row["status"] = "done"
            suite["passed"] = sum(1 for r in suite["rows"] if r["passed"])  # live score, not just at the end
        suite["status"] = "completed"
        suite["passed"] = sum(1 for r in suite["rows"] if r["passed"])
        suite["finished_at"] = datetime.now(timezone.utc).isoformat()


@router.post("/suite")
async def start_suite() -> dict[str, Any]:
    if _suite_busy():
        raise HTTPException(409, "A suite is already running")
    _SUITES.clear()  # only the latest suite is ever shown; its runs replace the previous one's anyway
    sid = uuid.uuid4().hex[:8]
    _SUITES[sid] = {
        "id": sid, "status": "queued", "started_at": datetime.now(timezone.utc).isoformat(),
        "extractor": active_extractor_label(), "passed": 0,
        "rows": [{"id": m["id"], "title": m["title"], "file": m["file"], "expected": m["expected"],
                  "actual": None, "passed": None, "status": "pending", "run_id": None} for m in manifest()],
    }
    keep_task(asyncio.create_task(asyncio.to_thread(_run_suite, sid)))
    return {"suite_id": sid}


@router.get("/suite/{suite_id}")
def suite_status(suite_id: str) -> dict[str, Any]:
    s = _SUITES.get(suite_id)
    if s is None:
        raise HTTPException(404, "Suite not found")
    return s


@router.get("/suite")
def latest_suite() -> dict[str, Any] | None:
    if not _SUITES:
        return None
    return list(_SUITES.values())[-1]
