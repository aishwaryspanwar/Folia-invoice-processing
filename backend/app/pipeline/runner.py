"""Pipeline orchestration. Every stage writes events to run_events, the single source of truth
for the live view (SSE), the audit trail and the dashboard.

Runs are processed one at a time, like a queue: PO balances are read during reconciliation and written
at decision time. LEDGER_LOCK serialises everything that reads-then-writes PO balances or invoice
status (runs, reviews and demo resets), so a balance can't change between a run's checks and its decision.
"""
from __future__ import annotations

import json
import logging
import threading
import time
from collections.abc import Callable
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any

from sqlmodel import Session, func, select

from ..config import settings
from ..db import engine
from ..models import Invoice, RuleResultRow, Run, RunEvent
from ..money import fmt_inr, to_str
from ..policy import get_policy
from ..schemas import Decision, RuleResult, Severity
from . import billing
from .decide import decide, next_action
from .duplicates import check_duplicates, file_duplicate
from .explain import llm_summary, template_summary
from .extract.cache import extract_with_cache
from .ingest import ingest
from .normalize import normalize
from .po_match import line_dicts, match_po, pretax_amount
from .reconcile import reconcile
from .rules import RuleContext, run_rules
from .verify import verify
from .vendor import resolve_vendor

log = logging.getLogger("folia.runner")

STAGES: list[tuple[str, str]] = [
    ("ingest", "Ingest"), ("extract", "Extract"), ("verify", "Verify"), ("normalize", "Normalize"),
    ("vendor", "Vendor"), ("po_match", "PO match"), ("reconcile", "Reconcile"),
    ("duplicates", "Duplicates"), ("rules", "Rules"), ("decide", "Decide"),
]
STAGE_LABEL = dict(STAGES)
SEV_WORD = {"WARN": "NOTE"}  # the UI calls a WARN a "note"

STATUS_FOR = {
    Decision.APPROVED: "approved", Decision.APPROVED_WITH_NOTE: "approved_with_note",
    Decision.NEEDS_REVIEW: "needs_review", Decision.REJECTED: "rejected",
}

LEDGER_LOCK = threading.Lock()


def _now() -> datetime:
    return datetime.now(timezone.utc)


class Emitter:
    def __init__(self, session: Session, run_id: int) -> None:
        self.s = session
        self.run_id = run_id
        last = session.exec(select(func.max(RunEvent.seq)).where(RunEvent.run_id == run_id)).one()
        self.seq = int(last or 0)

    def emit(self, stage: str, status: str, detail: str = "", payload: dict[str, Any] | None = None,
             commit: bool = True) -> None:
        """commit=False lets a caller put the event in the same transaction as the change it records."""
        self.seq += 1
        self.s.add(RunEvent(run_id=self.run_id, seq=self.seq, stage=stage, status=status, detail=detail,
                            payload_json=json.dumps(payload or {}, default=str, ensure_ascii=False)))
        if commit:
            self.s.commit()


def _supersede(s: Session, old_run_id: int, new_run_id: int) -> None:
    """A re-read replaces the failed run's item in the review queue (caller commits). Only an item still
    waiting counts: if someone already decided it by hand, their decision stands."""
    old = s.exec(select(Invoice).where(Invoice.run_id == old_run_id)).first()
    if old is None or old.status != "needs_review":
        return
    old.status = "superseded"
    s.add(old)
    Emitter(s, old_run_id).emit("review", "superseded", f"Replaced by a new reading of the same file (run #{new_run_id})",
                                {"new_run_id": new_run_id}, commit=False)


def run_pipeline(run_id: int, delay_ms: int | None = None) -> str | None:
    with LEDGER_LOCK:
        return _run(run_id, delay_ms)


def _run(run_id: int, delay_ms: int | None) -> str | None:
    policy = get_policy()
    if delay_ms is None:
        delay_ms = settings.stage_delay_ms_override if settings.stage_delay_ms_override is not None \
            else policy.demo.stage_delay_ms
    delay = max(0, delay_ms) / 1000.0
    t0 = time.perf_counter()

    with Session(engine) as s:
        run = s.get(Run, run_id)
        if run is None:
            return None
        ev = Emitter(s, run_id)
        run.status = "running"
        s.add(run)
        s.commit()
        ev.emit("run", "run_started", f"Processing {run.file_name}",
                {"file_name": run.file_name, "source": run.source, "scenario_id": run.scenario_id,
                 "stages": [{"key": k, "label": v} for k, v in STAGES]})

        st: dict[str, Any] = {}
        ctx = RuleContext(policy=policy, today=settings.today())
        extra_results: list[RuleResult] = []
        broken: dict[str, Any] = {"flag": False}

        def stage(key: str, fn: Callable[[], tuple[str, dict[str, Any]] | None], always: bool = False) -> None:
            if broken["flag"] and not always:
                ev.emit(key, "stage_skipped", broken.get("why") or "Skipped: an earlier stage could not complete")
                return
            ev.emit(key, "stage_started", f"{STAGE_LABEL[key]}…")
            if delay:
                time.sleep(delay)
            try:
                out = fn()
                if out is None:
                    return  # stage emitted its own terminal event
                detail, payload = out
                ev.emit(key, "stage_completed", detail, payload)
            except Exception as exc:  # never crash the run; degrade to human review
                log.exception("stage %s failed for run %s", key, run_id)
                s.rollback()
                broken["flag"] = True
                extra_results.append(RuleResult(
                    code="R99", severity=Severity.HOLD, title="Processing error",
                    message=f"The {STAGE_LABEL[key]} step hit an internal error ({type(exc).__name__}); "
                            "a person should process this invoice.",
                    evidence={"stage": key, "error": str(exc)[:300]}))
                # plain words for the reader; the exception stays in the payload and the server log for engineers
                ev.emit(key, "stage_failed", "This step hit an internal error, so a person should process this invoice.",
                        {"error": f"{type(exc).__name__}: {exc}"[:1000]})

        # 1. ingest -------------------------------------------------------------------------
        def do_ingest() -> tuple[str, dict[str, Any]]:
            info = ingest(Path(run.file_path))
            st["ingest"] = info
            run.file_hash = info["file_hash"]
            # the same file uploaded again: flag it now, so the duplicate rule fires even if reading fails below
            same = file_duplicate(s, info["file_hash"], {run_id} | ({run.retry_of} if run.retry_of else set()))
            if same:
                ctx.dup = same
                info["duplicate_of_run"] = same["match"]["run_id"]
            run.doc_kind = info["doc_kind"]
            s.add(run)
            s.commit()
            ctx.doc_kind = info["doc_kind"]
            payload = {k: v for k, v in info.items() if k != "text_layer"}
            if not info["pages"]:
                return (f"Could not open this as a PDF (damaged, or not really a PDF); SHA-256 {info['file_hash'][:12]}…",
                        payload)
            kind = "digital PDF with a text layer" if info["doc_kind"] == "digital" else "scanned image (no text layer)"
            pages = f"{info['pages']} page" + ("" if info["pages"] == 1 else "s")
            return (f"{pages}, {kind}; SHA-256 {info['file_hash'][:12]}…", payload)

        stage("ingest", do_ingest)

        # 2. extract ------------------------------------------------------------------------
        def do_extract() -> tuple[str, dict[str, Any]] | None:
            if (ctx.dup or {}).get("tier") == 1:
                # the exact file is already on record: never pay for a second reading (no Gemini call).
                # Reject it as a duplicate, carrying over whatever the earlier run already read.
                m = ctx.dup["match"]
                earlier = s.get(Invoice, m["invoice_id"])
                earlier_run = s.get(Run, m["run_id"]) if m.get("run_id") else None
                st["copied_from"] = earlier
                run.extractor_used = "none"
                if earlier_run is not None:
                    run.vendor_name = earlier_run.vendor_name
                    run.invoice_no = earlier_run.invoice_no
                    run.total = earlier_run.total
                s.add(run)
                s.commit()
                ctx.extraction_ok = False
                ctx.not_read_duplicate = True
                broken["flag"] = True
                broken["why"] = "Skipped: this exact file is already on record"
                where = f"run #{m['run_id']}" if m.get("run_id") else "an earlier invoice"
                ev.emit("extract", "stage_skipped", f"Not read again: the exact same file is already on record ({where})",
                        {"duplicate_of_run": m.get("run_id"), "duplicate_of_invoice": m.get("invoice_id")})
                return None
            res = extract_with_cache(s, Path(run.file_path), st["ingest"]["file_hash"])
            x = res["extraction"]
            run.extractor_used = res["extractor"] or "none"
            s.add(run)
            s.commit()
            if x is None:
                ctx.extraction_ok = False
                ctx.extraction_error = "all extractors failed"
                ctx.extraction_busy = res["busy"]
                broken["flag"] = True
                live = [a for a in res["attempts"] if a["extractor"] != "fixture"]
                # plain-language summary up front; the raw provider errors stay in the payload for engineers
                if res["busy"]:
                    detail = ("The AI reading service was temporarily busy, so this invoice wasn't read. "
                              "Nothing is wrong with the file; try reading it again in a minute.")
                else:
                    why = ("the AI reader could not pull invoice fields out of it" if live
                           else "no AI reader is set up for new uploads, and there is no saved reading of this file")
                    detail = f"Couldn't read this file: {why}. A person needs to look at it."
                ev.emit("extract", "stage_failed", detail, {"attempts": res["attempts"], "busy": res["busy"]})
                return None
            st["extraction"] = x
            src = {"hit": "from cache", "fixture": "saved reading", "miss": "live call"}[res["cache"]]
            who = "saved reading" if res["extractor"] == "fixture" else f"read by {res['extractor']}"
            n = len(x.line_items)
            how = who if res["cache"] == "fixture" else f"{who} · {src}"
            return (f"{how} · {n} line item(s), invoice {x.invoice_number or '?'}",
                    {"extractor": res["extractor"], "cache": res["cache"], "attempts": res["attempts"],
                     "extraction": x.model_dump()})

        stage("extract", do_extract)

        # 3. verify -------------------------------------------------------------------------
        def do_verify() -> tuple[str, dict[str, Any]]:
            v = verify(st["extraction"], st["ingest"].get("text_layer"), st["ingest"]["doc_kind"], policy)
            st["verify"] = v
            ctx.verification = v
            run.trust_level = v["trust_level"]
            s.add(run)
            s.commit()
            return (f"Trust {v['trust_level'].upper()}: {v['passed_count']}/{v['total_count']} checks passed", v)

        stage("verify", do_verify)

        # 4. normalize ----------------------------------------------------------------------
        def do_normalize() -> tuple[str, dict[str, Any]]:
            inv = normalize(st["extraction"])
            st["inv"] = inv
            ctx.inv = inv
            run.vendor_name = inv.vendor_name
            run.invoice_no = inv.invoice_no
            run.total = to_str(inv.total)
            s.add(run)
            s.commit()
            bits = [f"invoice key {inv.invoice_no_norm}", f"pre-tax {fmt_inr(inv.subtotal)}",
                    f"tax {fmt_inr(inv.tax_total)}"]
            if inv.tax_inclusive:
                bits.append("tax-inclusive split applied")
            return ("; ".join(bits), inv.model_dump(mode="json"))

        stage("normalize", do_normalize)

        # 5. vendor -------------------------------------------------------------------------
        def do_vendor() -> tuple[str, dict[str, Any]]:
            vr = resolve_vendor(s, st["inv"])
            st["vendor"] = vr
            ctx.vendor_res = vr
            if vr.get("vendor"):
                run.vendor_name = vr["vendor"]["name"]
                s.add(run)
                s.commit()
            return (vr["detail"], vr)

        stage("vendor", do_vendor)

        # 6. PO match -----------------------------------------------------------------------
        def do_match() -> tuple[str, dict[str, Any]]:
            m = match_po(s, st["inv"], st["vendor"].get("vendor"), policy)
            st["match"] = m
            ctx.match = m
            return (f"{m['match_type'].upper()}: {m.get('detail', '')}", m)

        stage("po_match", do_match)

        # 7. reconcile ----------------------------------------------------------------------
        def do_reconcile() -> tuple[str, dict[str, Any]]:
            rc = reconcile(st["inv"], st["match"], st["vendor"].get("vendor"), policy)
            st["recon"] = rc
            ctx.recon = rc
            if not rc["performed"]:
                return (rc["reason"], rc)
            h = rc["header"]
            pretax = Decimal(h["invoice_pretax"]) if h["invoice_pretax"] else None
            return (f"{len(rc['lines'])} line(s) compared ({rc['mode']} level); invoice pre-tax {fmt_inr(pretax)} "
                    f"vs {fmt_inr(Decimal(h['remaining']))} remaining on {st['match']['po']['po_number']}", rc)

        stage("reconcile", do_reconcile)

        # 8. duplicates ---------------------------------------------------------------------
        def do_dupes() -> tuple[str, dict[str, Any]]:
            vendor = st["vendor"].get("vendor")
            d = check_duplicates(s, st["inv"], vendor["id"] if vendor else None, st["ingest"]["file_hash"], policy,
                                 exclude_run_ids={run_id} | ({run.retry_of} if run.retry_of else set()))
            st["dup"] = d
            ctx.dup = d
            return ((f"DUPLICATE (tier {d['tier']}): " if d["is_duplicate"] else "No duplicate: ") + d["detail"], d)

        stage("duplicates", do_dupes)

        # 9. rules --------------------------------------------------------------------------
        def do_rules() -> tuple[str, dict[str, Any]]:
            results = run_rules(ctx) + extra_results
            st["results"] = results
            counts = {sev.value: sum(1 for r in results if r.severity == sev) for sev in Severity}
            return (f"{len(results)} rules evaluated: " + ", ".join(f"{v} {SEV_WORD.get(k, k)}" for k, v in counts.items() if v),
                    {"results": [r.model_dump(mode="json") for r in results], "counts": counts})

        stage("rules", do_rules, always=True)

        # 10. decide ------------------------------------------------------------------------
        def do_decide() -> tuple[str, dict[str, Any]]:
            results: list[RuleResult] = st.get("results") or (run_rules(ctx) + extra_results)
            decision = decide(results)
            inv = st.get("inv")
            vendor = (st.get("vendor") or {}).get("vendor")
            match = st.get("match") or {}
            po = match.get("po")
            total = inv.total if inv else None
            prev = st.get("copied_from") if inv is None else None  # an exact re-upload: the earlier reading, if any
            if prev is not None:  # name the copy by what the earlier run read, not "Unknown vendor (no number)"
                who, number, amount = run.vendor_name, prev.invoice_no, (Decimal(prev.total) if prev.total else None)
            else:
                who = vendor["name"] if vendor else (inv.vendor_name if inv else None)
                number, amount = (inv.invoice_no if inv else None), total
            draft = template_summary(decision, results, who, number, amount, po["po_number"] if po else None)
            summary, summary_source = llm_summary(decision, results, draft)
            action = next_action(decision, results, total, vendor["name"] if vendor else None,
                                 inv.due_date.isoformat() if inv and inv.due_date else None)

            invoice = Invoice(
                run_id=run_id, vendor_id=vendor["id"] if vendor else (prev.vendor_id if prev else None),
                po_id=po["id"] if po else None,
                invoice_no=inv.invoice_no if inv else (prev.invoice_no if prev else None),
                invoice_no_norm=inv.invoice_no_norm if inv else (prev.invoice_no_norm if prev else None),
                invoice_date=inv.invoice_date if inv else (prev.invoice_date if prev else None),
                subtotal=to_str(pretax_amount(inv)) if inv else (prev.subtotal if prev else None),
                tax=to_str(inv.tax_total) if inv else (prev.tax if prev else None),
                total=to_str(total) if inv else (prev.total if prev else None),
                file_hash=run.file_hash, decision=decision.value, status=STATUS_FOR[decision],
                bank_account=inv.bank_account if inv else (prev.bank_account if prev else None),
                lines_json=line_dicts(inv) if inv else (prev.lines_json if prev else "[]"),
                line_matches_json=json.dumps([
                    {"inv_idx": ln["inv_idx"], "po_line_id": ln["po_line_id"], "qty": ln["qty"]}
                    for ln in (st.get("recon") or {}).get("lines", [])
                ]),
            )
            s.add(invoice)
            for r in results:
                s.add(RuleResultRow(run_id=run_id, code=r.code, severity=r.severity.value, title=r.title,
                                    message=r.message, evidence_json=json.dumps(r.evidence, default=str)))
            bill: dict[str, Any] = {"applied": False, "reason": "not approved, so the PO balance is untouched"}
            s.flush()
            if decision in (Decision.APPROVED, Decision.APPROVED_WITH_NOTE):
                bill = billing.apply_billing(s, invoice)
            run.decision = decision.value
            run.summary = summary
            run.next_action = action
            run.invoice_id = invoice.id
            s.add(run)
            if run.retry_of:
                _supersede(s, run.retry_of, run_id)
            s.commit()  # invoice + rule results + PO balance + run (+ the retried item leaving the queue) at once
            st["decision"] = decision
            return (f"{decision.value.replace('_', ' ')}. {summary}",
                    {"decision": decision.value, "summary": summary, "summary_source": summary_source,
                     "next_action": action, "trust_level": run.trust_level, "invoice_id": invoice.id,
                     "billing": bill})

        stage("decide", do_decide, always=True)

        if "decision" not in st:  # decide itself failed: last-resort record
            run.decision = Decision.NEEDS_REVIEW.value
            run.summary = "Held for human review: the pipeline could not complete."
            run.next_action = "Process this invoice manually."
            s.add(run)
            s.commit()

        duration = int((time.perf_counter() - t0) * 1000)
        run.status = "completed"
        run.finished_at = _now()
        run.duration_ms = duration
        s.add(run)
        s.commit()
        ev.emit("run", "run_completed", f"Decision: {run.decision}",
                {"decision": run.decision, "duration_ms": duration, "invoice_id": run.invoice_id})
        log.info("run %s finished: %s in %sms", run_id, run.decision, duration)
        return run.decision
