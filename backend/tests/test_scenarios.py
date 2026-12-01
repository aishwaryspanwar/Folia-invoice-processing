"""End-to-end: S1→S9 in order through the real pipeline with the offline fixture extractor."""
from decimal import Decimal

from sqlmodel import Session, select

from app.api.demo_catalog import manifest
from app.config import settings
from app.db import engine
from app.models import Invoice, PurchaseOrder, RuleResultRow, Run
from app.pipeline.runner import run_pipeline

EXPECTED_FLAGS = {
    "S2": {"R10": "WARN"},
    "S4": {"R12": "HOLD", "R11": "HOLD"},
    "S5": {"R13": "BLOCK"},
    "S6": {"R06": "HOLD"},
    "S7": {"R02": "HOLD", "R07": "HOLD"},
    "S8": {"R14": "HOLD"},
    "S9": {"R04": "BLOCK"},
}


def _run(sc):
    with Session(engine) as s:
        run = Run(file_name=sc["file"], file_path=str(settings.demo_dir / sc["file"]), source="suite",
                  scenario_id=sc["id"])
        s.add(run)
        s.commit()
        s.refresh(run)
        rid = run.id
    return rid, run_pipeline(rid, 0)


def _rules(rid):
    with Session(engine) as s:
        return {r.code: r for r in s.exec(select(RuleResultRow).where(RuleResultRow.run_id == rid)).all()}


def _po(number):
    with Session(engine) as s:
        return s.exec(select(PurchaseOrder).where(PurchaseOrder.po_number == number)).one()


def test_all_scenarios_in_order(session):
    scenarios = manifest()
    assert [s["id"] for s in scenarios] == [f"S{i}" for i in range(1, 10)]
    results = {}
    for sc in scenarios:
        rid, decision = _run(sc)
        rules = _rules(rid)
        results[sc["id"]] = decision
        assert decision == sc["expected"], (
            f"{sc['id']} expected {sc['expected']} got {decision}: "
            + "; ".join(f"{c}={r.severity} {r.message}" for c, r in rules.items() if r.severity not in ("PASS", "INFO"))
        )
        for code, sev in EXPECTED_FLAGS.get(sc["id"], {}).items():
            assert rules[code].severity == sev, f"{sc['id']} {code}: {rules[code].severity} {rules[code].message}"
        if sc["id"] == "S3":
            po = _po("PO-1042")
            assert Decimal(po.total) - Decimal(po.billed_amount) == Decimal("40000.00")
        if sc["id"] == "S4":
            # held invoices do not consume balance
            po = _po("PO-1042")
            assert Decimal(po.total) - Decimal(po.billed_amount) == Decimal("40000.00")
            assert "₹40,000.00 remaining" in _rules(rid)["R12"].message
        if sc["id"] == "S7":
            with Session(engine) as s:
                assert s.get(Run, rid).trust_level == "low"
    assert len(results) == 9


def test_rerun_same_file_is_tier1_duplicate(session):
    s1 = manifest()[0]
    _, d1 = _run(s1)
    rid2, d2 = _run(s1)
    assert d1 == "APPROVED"
    assert d2 == "REJECTED"
    import json
    assert json.loads(_rules(rid2)["R13"].evidence_json)["tier"] == 1


def test_extraction_cached_and_idempotent(session):
    from app.models import ExtractionCache

    s1 = manifest()[0]
    rid, _ = _run(s1)
    with Session(engine) as s:
        run = s.get(Run, rid)
        assert s.get(ExtractionCache, run.file_hash) is not None
        inv = s.get(Invoice, run.invoice_id)
        assert inv.total == "99120.00"
