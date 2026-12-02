from __future__ import annotations

import asyncio
import json
import re
import uuid
from datetime import date, datetime, time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Query, Request, UploadFile
from fastapi.responses import FileResponse
from sqlmodel import Session, col, func, select
from sse_starlette.sse import EventSourceResponse

from ..config import settings
from ..db import engine, get_session
from ..models import Invoice, PurchaseOrder, Review, RuleResultRow, Run, RunEvent
from ..pipeline.runner import STAGES, run_pipeline
from ..pipeline.short import short_for, short_reason
from .demo_catalog import scenario_by_id
from .outcomes import documents

router = APIRouter(prefix="/api/runs", tags=["runs"])

_TASKS: set[asyncio.Task[Any]] = set()
_RETRY_LOCK = asyncio.Lock()  # two clicks on "Try reading again" must not start two re-reads
MAX_UPLOAD_BYTES = 15 * 1024 * 1024


def keep_task(task: asyncio.Task[Any]) -> None:
    """The event loop holds only weak references to tasks; keep ours alive until they finish."""
    _TASKS.add(task)
    task.add_done_callback(_TASKS.discard)


def launch(run_id: int) -> None:
    keep_task(asyncio.create_task(asyncio.to_thread(run_pipeline, run_id)))


def create_run(session: Session, file_name: str, file_path: Path, source: str, scenario_id: str | None = None,
               retry_of: int | None = None) -> Run:
    run = Run(file_name=file_name, file_path=str(file_path), source=source, scenario_id=scenario_id,
              retry_of=retry_of)
    session.add(run)
    session.commit()
    session.refresh(run)
    return run


def run_row(r: Run) -> dict[str, Any]:
    return {
        "id": r.id, "file_name": r.file_name, "source": r.source, "scenario_id": r.scenario_id,
        "status": r.status, "decision": r.decision, "trust_level": r.trust_level, "doc_kind": r.doc_kind,
        "extractor_used": r.extractor_used, "vendor_name": r.vendor_name, "invoice_no": r.invoice_no,
        "total": r.total, "summary": r.summary, "next_action": r.next_action, "invoice_id": r.invoice_id,
        "started_at": r.started_at.isoformat() if r.started_at else None,
        "finished_at": r.finished_at.isoformat() if r.finished_at else None, "duration_ms": r.duration_ms,
        "retry_of": r.retry_of,
    }


def event_row(e: RunEvent) -> dict[str, Any]:
    return {"seq": e.seq, "stage": e.stage, "status": e.status, "detail": e.detail,
            "payload": json.loads(e.payload_json or "{}"), "ts": e.ts.isoformat()}


@router.post("")
async def upload(file: UploadFile = File(...), session: Session = Depends(get_session)) -> dict[str, Any]:
    name = Path(file.filename or "invoice.pdf").name
    data = await file.read()
    if not data:
        raise HTTPException(400, "Empty file")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "File too large (max 15 MB)")
    if not data.startswith(b"%PDF"):
        raise HTTPException(415, "Only PDF invoices are supported")
    safe = re.sub(r"[^A-Za-z0-9._-]", "_", name)[-80:]
    dest = settings.uploads_dir / f"{uuid.uuid4().hex[:10]}_{safe}"
    dest.write_bytes(data)
    run = create_run(session, name, dest, "upload")
    assert run.id is not None
    launch(run.id)
    return {"run_id": run.id}


@router.post("/demo/{scenario_id}")
async def run_demo(scenario_id: str, session: Session = Depends(get_session)) -> dict[str, Any]:
    sc = scenario_by_id(scenario_id)
    if sc is None:
        raise HTTPException(404, f"Unknown scenario {scenario_id}")
    path = settings.demo_dir / sc["file"]
    run = create_run(session, sc["file"], path, "demo", sc["id"])
    assert run.id is not None
    launch(run.id)
    return {"run_id": run.id}


@router.get("")
def list_runs(
    session: Session = Depends(get_session),
    decision: str | None = None,
    outcome: str | None = None,
    vendor: str | None = None,
    q: str | None = None,
    source: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(25, ge=1, le=200),
) -> dict[str, Any]:
    stmt = select(Run)
    if decision:  # what the pipeline decided on this run
        stmt = stmt.where(col(Run.decision).in_(decision.split(",")))
    if outcome:  # where the document stands now (same rule as the dashboard counts); every run of it is listed
        wanted = {o.strip().lower() for o in outcome.split(",")}
        ids = [i for d in documents(session) if d.outcome in wanted for i in d.run_ids]
        stmt = stmt.where(col(Run.id).in_(ids))
    def like(text: str) -> str:  # % and _ typed by a user are literal characters, not wildcards
        return "%" + text.replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_") + "%"

    if vendor:
        stmt = stmt.where(col(Run.vendor_name).ilike(like(vendor), escape="\\"))
    if source:
        stmt = stmt.where(Run.source == source)
    if q:
        pat = like(q)
        stmt = stmt.where(col(Run.vendor_name).ilike(pat, escape="\\") | col(Run.invoice_no).ilike(pat, escape="\\")
                          | col(Run.file_name).ilike(pat, escape="\\"))
    if date_from:
        stmt = stmt.where(Run.started_at >= datetime.combine(date_from, time.min))
    if date_to:
        stmt = stmt.where(Run.started_at <= datetime.combine(date_to, time.max))
    total = session.exec(select(func.count()).select_from(stmt.subquery())).one()
    rows = session.exec(stmt.order_by(col(Run.id).desc()).offset((page - 1) * page_size).limit(page_size)).all()
    inv_ids = [r.invoice_id for r in rows if r.invoice_id]
    statuses = {i.id: i.status for i in session.exec(select(Invoice).where(col(Invoice.id).in_(inv_ids))).all()} if inv_ids else {}
    run_ids = [r.id for r in rows]
    rules: dict[int, list[RuleResultRow]] = {}
    if run_ids:
        for rr in session.exec(select(RuleResultRow).where(col(RuleResultRow.run_id).in_(run_ids))).all():
            rules.setdefault(rr.run_id, []).append(rr)
    items = []
    for r in rows:
        d = run_row(r)
        d["short_reason"] = short_reason(r.decision, rules.get(r.id or -1, []))
        d["invoice_status"] = statuses.get(r.invoice_id) if r.invoice_id else None
        items.append(d)
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.get("/{run_id}")
def run_detail(run_id: int, session: Session = Depends(get_session)) -> dict[str, Any]:
    run = session.get(Run, run_id)
    if run is None:
        raise HTTPException(404, "Run not found")
    events = session.exec(select(RunEvent).where(RunEvent.run_id == run_id).order_by(RunEvent.seq)).all()
    rules = session.exec(select(RuleResultRow).where(RuleResultRow.run_id == run_id).order_by(RuleResultRow.id)).all()
    invoice = session.get(Invoice, run.invoice_id) if run.invoice_id else None
    reviews = session.exec(select(Review).where(Review.run_id == run_id).order_by(Review.ts)).all()
    stages: dict[str, Any] = {}
    for e in events:
        if e.stage in dict(STAGES) and e.status in ("stage_completed", "stage_failed", "stage_skipped"):
            stages[e.stage] = {"status": e.status, "detail": e.detail, "payload": json.loads(e.payload_json or "{}")}
    po = session.get(PurchaseOrder, invoice.po_id) if invoice and invoice.po_id else None
    return {
        "run": {**run_row(run), "short_reason": short_reason(run.decision, rules)},
        "stage_defs": [{"key": k, "label": v} for k, v in STAGES],
        "stages": stages,
        "events": [event_row(e) for e in events],
        "rules": [{"code": r.code, "severity": r.severity, "title": r.title, "short": short_for(r), "message": r.message,
                   "evidence": json.loads(r.evidence_json or "{}")} for r in rules],
        "invoice": None if invoice is None else {
            "id": invoice.id, "status": invoice.status, "decision": invoice.decision, "po_id": invoice.po_id,
            "po_number": po.po_number if po else None, "invoice_no": invoice.invoice_no,
            "subtotal": invoice.subtotal, "tax": invoice.tax, "total": invoice.total, "billed": invoice.billed,
        },
        "reviews": [{"action": r.action, "reason": r.reason, "reviewer": r.reviewer, "ts": r.ts.isoformat(),
                     "previous_status": r.previous_status, "new_status": r.new_status} for r in reviews],
        # content-addressed: a different file can never be served from a cached URL
        "file_url": f"/api/runs/{run_id}/file?v={(run.file_hash or '')[:16]}",
        "can_retry": retry_blocker(session, run) is None,
    }


def retry_blocker(session: Session, run: Run) -> str | None:
    """Why this run can't be re-read now, or None if "Try reading again" is allowed."""
    if run.status != "completed":
        return "This run is still being processed"
    failed = session.exec(select(RunEvent).where(RunEvent.run_id == run.id, RunEvent.stage == "extract",
                                                 RunEvent.status == "stage_failed")).first()
    if failed is None:
        return "Only a run whose reading failed can be read again"
    inv = session.get(Invoice, run.invoice_id) if run.invoice_id else None
    if inv is None or inv.status != "needs_review":
        return "This invoice was already dealt with, so it can't be read again"
    pending = session.exec(select(Run).where(Run.retry_of == run.id,
                                             col(Run.status).in_(["queued", "running"]))).first()
    if pending is not None:
        return f"A new reading is already in progress (run #{pending.id})"
    if not Path(run.file_path).exists():
        return "The stored file is no longer available; please upload it again"
    return None


@router.post("/{run_id}/retry")
async def retry(run_id: int, session: Session = Depends(get_session)) -> dict[str, Any]:
    """Re-read a run whose extraction failed (typically the AI service was busy). The new run replaces the old
    item in the review queue when it completes."""
    async with _RETRY_LOCK:
        run = session.get(Run, run_id)
        if run is None:
            raise HTTPException(404, "Run not found")
        blocker = retry_blocker(session, run)
        if blocker:
            raise HTTPException(409, blocker)
        new = create_run(session, run.file_name, Path(run.file_path), run.source, run.scenario_id, retry_of=run_id)
    assert new.id is not None
    launch(new.id)
    return {"run_id": new.id}


@router.get("/{run_id}/file")
def run_file(run_id: int, session: Session = Depends(get_session)) -> FileResponse:
    run = session.get(Run, run_id)
    if run is None or not Path(run.file_path).exists():
        raise HTTPException(404, "File not found")
    return FileResponse(run.file_path, media_type="application/pdf", filename=run.file_name,
                        content_disposition_type="inline", headers={"Cache-Control": "no-store"})


@router.get("/{run_id}/stream")
async def stream(run_id: int, request: Request) -> EventSourceResponse:
    """Replay all existing events, then stream new ones until run_completed."""

    async def gen() -> Any:
        last = 0
        idle_polls = 0
        while True:
            with Session(engine) as s:
                evs = s.exec(select(RunEvent).where(RunEvent.run_id == run_id, RunEvent.seq > last)
                             .order_by(RunEvent.seq)).all()
                run_exists = s.get(Run, run_id) is not None
            if not run_exists:
                yield {"event": "error", "data": json.dumps({"error": "run not found"})}
                return
            for e in evs:
                last = e.seq
                yield {"event": "message", "id": str(e.seq), "data": json.dumps(event_row(e), default=str)}
                if e.status == "run_completed":
                    return
            if await request.is_disconnected():
                return
            idle_polls = 0 if evs else idle_polls + 1
            if idle_polls > 3000:  # ~10 minutes without progress
                return
            await asyncio.sleep(0.2)

    return EventSourceResponse(gen(), ping=15)
