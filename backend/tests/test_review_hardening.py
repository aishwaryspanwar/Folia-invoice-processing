"""Edge cases from QA: simultaneous reviews, padded reasons, literal search, honest totals, ids never reused."""
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal

from fastapi.testclient import TestClient

from app.main import app
from tests.test_api import _demo, _po_remaining


def _held_s4(c):
    c.post("/api/demo/reset")
    _demo(c, "S3")
    d = _demo(c, "S4")
    assert d["run"]["decision"] == "NEEDS_REVIEW"
    return d["invoice"]["id"]


def test_simultaneous_approvals_bill_once(session):
    with TestClient(app) as c:
        inv = _held_s4(c)
        body = {"action": "approve", "reason": "PO amendment approved by procurement"}
        with ThreadPoolExecutor(5) as pool:
            codes = sorted(pool.map(lambda _: c.post(f"/api/review/{inv}", json=body).status_code, range(5)))
        assert codes == [200, 409, 409, 409, 409]
        assert _po_remaining("PO-1042") == Decimal("-10000.00")  # billed exactly once


def test_approve_racing_reject_only_one_wins(session):
    with TestClient(app) as c:
        inv = _held_s4(c)
        bodies = [{"action": "approve", "reason": "Approved after checking"},
                  {"action": "reject", "reason": "Rejected after checking"}]
        with ThreadPoolExecutor(2) as pool:
            codes = sorted(pool.map(lambda b: c.post(f"/api/review/{inv}", json=b).status_code, bodies))
        assert codes == [200, 409]
        status = c.get(f"/api/runs/{_demo_run_id(c, inv)}").json()["invoice"]
        # whichever won, status and balance agree: billed iff approved
        assert status["billed"] == (status["status"] == "approved")


def _demo_run_id(c, inv):
    return next(r["id"] for r in c.get("/api/runs").json()["items"] if r["invoice_id"] == inv)


def test_reason_rules(session):
    with TestClient(app) as c:
        inv = _held_s4(c)
        for bad in ("a   b", "  abcd  ", "a b c d", "x" * 1001):
            r = c.post(f"/api/review/{inv}", json={"action": "approve", "reason": bad})
            assert r.status_code == 422, bad
            assert "String should" not in r.text  # human message, not the validator's
        r = c.post(f"/api/review/{inv}", json={"action": "approve", "reason": "ok   this   is fine"})
        assert r.status_code == 200
        detail = c.get(f"/api/runs/{_demo_run_id(c, inv)}").json()
        assert detail["reviews"][0]["reason"] == "ok this is fine"


def test_search_treats_wildcards_literally(session):
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        _demo(c, "S1")
        assert c.get("/api/runs", params={"q": "%"}).json()["total"] == 0
        _demo(c, "S2")
        # "_" only matches runs that really contain an underscore, not every run
        for item in c.get("/api/runs", params={"q": "_"}).json()["items"]:
            assert "_" in f"{item['file_name']}{item['vendor_name']}{item['invoice_no']}"
        assert c.get("/api/runs", params={"q": "S1_%"}).json()["total"] == 0


def test_stats_follow_overrides_and_count_a_document_once(session):
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        _demo(c, "S5")
        _demo(c, "S5")  # the same PDF twice
        st = c.get("/api/stats").json()
        one = Decimal(c.get("/api/runs").json()["items"][0]["total"])
        assert Decimal(st["value_blocked"]) == one
        s9 = _demo(c, "S9")
        assert s9["run"]["decision"] == "REJECTED"
        r = c.post(f"/api/review/{s9['invoice']['id']}", json={"action": "override", "reason": "CFO approved this vendor"})
        assert r.status_code == 200
        assert Decimal(c.get("/api/stats").json()["value_blocked"]) == one  # S9 no longer counts as stopped


def test_run_ids_are_not_reused_after_reset(session):
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        first = _demo(c, "S1")["run"]["id"]
        c.post("/api/demo/reset")
        assert c.get(f"/api/runs/{first}").status_code == 404
        assert _demo(c, "S1")["run"]["id"] > first


def _approve_body(reason="PO amendment approved by procurement"):
    return {"action": "approve", "reason": reason}


def test_compare_and_set_alone_prevents_double_billing(session, monkeypatch):
    """Even with the in-process lock out of the way (e.g. two server processes), one request wins."""
    import contextlib

    import app.api.review as review

    monkeypatch.setattr(review, "LEDGER_LOCK", contextlib.nullcontext())
    with TestClient(app) as c:
        inv = _held_s4(c)
        with ThreadPoolExecutor(5) as pool:
            codes = sorted(pool.map(lambda _: c.post(f"/api/review/{inv}", json=_approve_body()).status_code, range(5)))
        assert codes == [200, 409, 409, 409, 409]
        assert _po_remaining("PO-1042") == Decimal("-10000.00")


def test_review_audit_event_is_written_with_the_decision(session):
    with TestClient(app) as c:
        inv = _held_s4(c)
        with ThreadPoolExecutor(3) as pool:
            list(pool.map(lambda _: c.post(f"/api/review/{inv}", json=_approve_body()), range(3)))
        d = c.get(f"/api/runs/{_demo_run_id(c, inv)}").json()
        assert len(d["reviews"]) == 1
        assert [e["status"] for e in d["events"]].count("review") == 1


def test_conflict_message_is_plain_english(session):
    with TestClient(app) as c:
        inv = _held_s4(c)
        c.post(f"/api/review/{inv}", json=_approve_body())
        r = c.post(f"/api/review/{inv}", json=_approve_body())
        assert r.status_code == 409
        assert r.json()["detail"].startswith("This invoice is already approved")


def _blocked_while_ledger_busy(call):
    """Run `call` in a thread while another thread holds the ledger lock; report whether it waited."""
    import threading

    from app.pipeline.runner import LEDGER_LOCK

    LEDGER_LOCK.acquire()
    done = threading.Event()
    result = {}
    t = threading.Thread(target=lambda: (result.setdefault("r", call()), done.set()))
    t.start()
    waited = not done.wait(0.4)
    LEDGER_LOCK.release()
    t.join(10)
    return waited, result["r"]


def test_review_waits_for_an_in_flight_run(session):
    """A run reads PO balances in reconcile and writes them in decide; a review must not slip in between."""
    with TestClient(app) as c:
        inv = _held_s4(c)
        waited, r = _blocked_while_ledger_busy(lambda: c.post(f"/api/review/{inv}", json=_approve_body()))
        assert waited and r.status_code == 200


def test_reset_waits_for_an_in_flight_run_and_gives_up_politely(session, monkeypatch):
    import app.api.demo as demo

    with TestClient(app) as c:
        waited, r = _blocked_while_ledger_busy(lambda: c.post("/api/demo/reset"))
        assert waited and r.status_code == 200
        monkeypatch.setattr(demo, "RESET_WAIT_S", 0.1)
        _, r = _blocked_while_ledger_busy(lambda: c.post("/api/demo/reset"))
        assert r.status_code == 409 and "still being processed" in r.json()["detail"]


def test_stage_crash_degrades_to_review_without_leaking_the_exception(session, monkeypatch):
    import app.pipeline.runner as runner

    def boom(*_a, **_k):
        raise RuntimeError("secret internal detail")

    monkeypatch.setattr(runner, "reconcile", boom)
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        d = _demo(c, "S1")
        assert d["run"]["decision"] == "NEEDS_REVIEW"
        stage = d["stages"]["reconcile"]
        assert stage["status"] == "stage_failed" and "secret" not in stage["detail"]
        assert "RuntimeError" in stage["payload"]["error"]  # kept for engineers


def test_dashboard_counts_follow_the_same_rule_as_the_money(session):
    """QA: S5 twice + S9 overridden showed '3 Rejected, 100%' next to one invoice's worth of 'stopped'."""
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        s5 = _demo(c, "S5")
        _demo(c, "S5")
        s9 = _demo(c, "S9")
        r = c.post(f"/api/review/{s9['invoice']['id']}", json={"action": "override", "reason": "CFO approved this vendor"})
        assert r.status_code == 200
        st = c.get("/api/stats").json()
        assert st["total_runs"] == 3 and st["total_documents"] == 2
        assert (st["rejected"], st["approved"], st["approved_by_reviewer"]) == (1, 1, 1)
        assert sum(st[k] for k in ("approved", "approved_with_note", "needs_review", "rejected")) == st["total_documents"]
        assert Decimal(st["value_blocked"]) == Decimal(s5["run"]["total"])
        assert Decimal(st["value_reviewer_approved"]) == Decimal(s9["run"]["total"])  # the override is visible
        assert Decimal(st["value_auto_approved"]) == 0 and st["touchless_rate"] == 0.0
        # clicking the "Rejected" tile lists every submission of the one rejected invoice
        rejected_runs = c.get("/api/runs", params={"outcome": "REJECTED"}).json()["items"]
        assert sorted(x["scenario_id"] for x in rejected_runs) == ["S5", "S5"]
        assert [x["scenario_id"] for x in c.get("/api/runs", params={"outcome": "APPROVED"}).json()["items"]] == ["S9"]


def test_auto_approved_value_includes_invoices_paid_with_a_note(session):
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        s2 = _demo(c, "S2")
        assert s2["run"]["decision"] == "APPROVED_WITH_NOTE"
        st = c.get("/api/stats").json()
        assert Decimal(st["value_auto_approved"]) == Decimal(s2["run"]["total"])
        assert st["approved_with_note"] == 1 and st["touchless_rate"] == 100.0


def test_a_paid_invoice_resubmitted_counts_once_as_paid(session):
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        s1 = _demo(c, "S1")
        assert _demo(c, "S1")["run"]["decision"] == "REJECTED"  # exact-file duplicate, correctly stopped
        st = c.get("/api/stats").json()
        assert (st["total_documents"], st["approved"], st["rejected"]) == (1, 1, 0)
        assert Decimal(st["value_auto_approved"]) == Decimal(s1["run"]["total"]) and Decimal(st["value_blocked"]) == 0
