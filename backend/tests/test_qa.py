"""Pre-submission QA: status codes for every bad input, upload limits, review conflicts, the Gemini client's
lifetime, duplicate re-uploads, the scenario suite, and dashboard counts that always agree."""
import gc
import io
import time
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from reportlab.pdfgen import canvas
from sqlmodel import Session, select

from app.config import settings
from app.db import engine
from app.main import app
from app.models import Review
from app.pipeline.extract import gemini
from tests.test_api import _demo

REASON = "Checked with the vendor by phone; amounts confirmed."


def _pdf(text: str) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 720, text)
    c.save()
    return buf.getvalue()


def _wait(c, rid):
    for _ in range(400):
        d = c.get(f"/api/runs/{rid}").json()
        if d["run"]["status"] == "completed":
            return d
        time.sleep(0.05)
    raise AssertionError(f"run {rid} did not finish")


def _upload(c, data, name="new.pdf"):
    r = c.post("/api/runs", files={"file": (name, data, "application/pdf")})
    assert r.status_code == 200, r.text
    return _wait(c, r.json()["run_id"])


@pytest.fixture()
def client(session):
    with TestClient(app) as c:
        yield c


# ---- read endpoints -------------------------------------------------------------------------------
def test_read_endpoints_answer_with_the_expected_shape(client):
    assert client.get("/api/health").status_code == 200
    vendors = client.get("/api/vendors").json()
    assert vendors and {"id", "name"} <= set(vendors[0])
    pos = client.get("/api/pos").json()
    assert pos and {"po_number", "total", "remaining", "lines", "invoices"} <= set(pos[0])
    policy = client.get("/api/policy").json()
    assert {"rules", "decision_map", "raw_yaml"} <= set(policy) and len(policy["rules"]) >= 17
    stats = client.get("/api/stats").json()
    assert {"processed", "approved", "approved_with_note", "needs_review", "rejected", "pending_review"} <= set(stats)
    demos = client.get("/api/demo/invoices").json()
    assert [d["id"] for d in demos] == [f"S{i}" for i in range(1, 10)]
    assert client.get("/api/demo/suite").status_code == 200  # null before any suite has run


# ---- 404 ------------------------------------------------------------------------------------------
@pytest.mark.parametrize("method,path", [
    ("get", "/api/runs/999999"),
    ("get", "/api/runs/999999/file"),
    ("post", "/api/runs/999999/retry"),
    ("get", "/api/demo/suite/nope1234"),
    ("post", "/api/runs/demo/S99"),
    ("get", "/api/no-such-endpoint"),
])
def test_unknown_things_are_404(client, method, path):
    assert getattr(client, method)(path).status_code == 404


def test_review_of_unknown_invoice_is_404(client):
    r = client.post("/api/review/999999", json={"action": "approve", "reason": REASON})
    assert r.status_code == 404


# ---- 422 ------------------------------------------------------------------------------------------
@pytest.mark.parametrize("path", [
    "/api/runs?page_size=0", "/api/runs?page_size=201", "/api/runs?page=-1", "/api/runs?date_from=2026-13-45",
    "/api/runs/abc",
])
def test_bad_query_values_are_422(client, path):
    assert client.get(path).status_code == 422


@pytest.mark.parametrize("body", [
    None,  # missing body
    {"reason": REASON},  # missing action
    {"action": "pay-twice", "reason": REASON},  # bad action
    {"action": "approve", "reason": "a  b  c"},  # under 5 non-space characters
    {"action": "approve", "reason": "x" * 1001},  # over the max
])
def test_bad_review_bodies_are_422(client, body):
    inv = _demo(client, "S6")["invoice"]["id"]
    r = client.post(f"/api/review/{inv}", json=body) if body is not None else client.post(f"/api/review/{inv}")
    assert r.status_code == 422


def test_malformed_json_is_422(client):
    r = client.post("/api/review/1", content=b"{not json", headers={"content-type": "application/json"})
    assert r.status_code == 422


# ---- upload ---------------------------------------------------------------------------------------
def test_upload_limits(client):
    assert client.post("/api/runs", files={"file": ("e.pdf", b"", "application/pdf")}).status_code == 400
    assert client.post("/api/runs", files={"file": ("x.txt", b"hello", "text/plain")}).status_code == 415
    assert client.post("/api/runs", files={"file": ("renamed.pdf", b"just text", "application/pdf")}).status_code == 415
    big = b"%PDF-1.4\n" + b"0" * (15 * 1024 * 1024 + 1)
    assert client.post("/api/runs", files={"file": ("big.pdf", big, "application/pdf")}).status_code == 413
    assert client.post("/api/runs").status_code == 422


def test_valid_upload_creates_a_run(client):
    d = _upload(client, _pdf("INVOICE 501 from a brand new vendor. Total 9,999.00"))
    assert d["run"]["id"] and d["run"]["status"] == "completed"


def test_same_pdf_twice_is_flagged_even_when_it_could_not_be_read(client):
    data = _pdf("INVOICE 777 nobody has seen. Total 1,234.00")
    first = _upload(client, data, "a.pdf")
    second = _upload(client, data, "a-again.pdf")
    assert first["run"]["decision"] == "NEEDS_REVIEW"  # unreadable (no extractor for new files in tests)
    r13 = next(r for r in second["rules"] if r["code"] == "R13")
    assert r13["severity"] == "BLOCK" and f"run #{first['run']['id']}" in r13["message"]
    assert second["run"]["decision"] == "REJECTED"
    queue = client.get("/api/review/queue").json()
    assert [q["run_id"] for q in queue].count(first["run"]["id"]) == 1
    assert second["run"]["id"] not in [q["run_id"] for q in queue]  # one review item, not two


# ---- review ---------------------------------------------------------------------------------------
def _body(action="approve", reason=REASON):
    return {"action": action, "reason": reason}


def test_approve_twice_and_approve_then_reject_conflict(client):
    inv = _demo(client, "S6")["invoice"]["id"]
    assert client.post(f"/api/review/{inv}", json=_body()).status_code == 200
    assert client.post(f"/api/review/{inv}", json=_body()).status_code == 409
    assert client.post(f"/api/review/{inv}", json=_body("reject")).status_code == 409


def test_two_concurrent_rejects_one_wins(client):
    inv = _demo(client, "S6")["invoice"]["id"]
    with ThreadPoolExecutor(2) as ex:
        codes = sorted(ex.map(lambda _: client.post(f"/api/review/{inv}", json=_body("reject")).status_code, range(2)))
    assert codes == [200, 409]


def test_unread_invoice_cannot_be_approved(client):
    d = _upload(client, _pdf("INVOICE 888 unreadable for the fixture extractor"))
    inv = d["invoice"]["id"]
    item = next(q for q in client.get("/api/review/queue").json() if q["invoice_id"] == inv)
    assert item["unread"] is True and item["can_approve"] is False
    for action in ("approve", "override"):
        r = client.post(f"/api/review/{inv}", json=_body(action))
        assert r.status_code == 409 and "never fully read" in r.json()["detail"]
    assert client.post(f"/api/review/{inv}", json=_body("reject")).status_code == 200  # rejecting still works


def test_html_in_a_reason_is_stored_as_plain_text(client):
    inv = _demo(client, "S6")["invoice"]["id"]
    evil = '<img src=x onerror="alert(1)"> <script>alert(2)</script> confirmed'
    assert client.post(f"/api/review/{inv}", json=_body(reason=evil)).status_code == 200
    with Session(engine) as s:
        stored = s.exec(select(Review).where(Review.invoice_id == inv)).one().reason
    assert stored == evil  # kept verbatim as text; the UI renders it as text, never as markup


# ---- Gemini client lifetime (bug: "client has been closed" mid-call) ------------------------------------
def test_gemini_client_stays_open_for_the_whole_call(monkeypatch):
    from google.genai import models

    monkeypatch.setattr(settings, "gemini_api_key", "test-key")
    seen = []

    def fake_generate_content(self, *, model, contents, config):
        gc.collect()  # anything unreferenced (the old bug: the Client itself) is collected and closed here
        http = self._api_client._httpx_client
        assert http is not None and not http.is_closed, "the genai client was closed mid-call"
        seen.append(model)
        return SimpleNamespace(parsed=None, text="{}")

    monkeypatch.setattr(models.Models, "generate_content", fake_generate_content)
    for _ in range(2):  # two extractions in a row, each with its own real client object
        gemini._call("gemini-test", 5.0, ["hello"])
    assert seen == ["gemini-test", "gemini-test"]


# ---- suite ----------------------------------------------------------------------------------------
def test_suite_runs_nine_of_nine_and_blocks_reset_meanwhile(client):
    assert client.post("/api/demo/reset").status_code == 200
    sid = client.post("/api/demo/suite").json()["suite_id"]
    r = client.post("/api/demo/reset")
    assert r.status_code == 409 and "suite is running" in r.json()["detail"]
    for _ in range(600):
        st = client.get(f"/api/demo/suite/{sid}").json()
        if st["status"] == "completed":
            break
        time.sleep(0.05)
    assert st["status"] == "completed" and st["passed"] == 9
    assert all(row["short_reason"] for row in st["rows"])


# ---- dashboard counts -----------------------------------------------------------------------------------
def _assert_counts_agree(client):
    s = client.get("/api/stats").json()
    assert s["approved"] + s["approved_with_note"] + s["needs_review"] + s["rejected"] == s["processed"]
    assert s["needs_review"] == s["pending_review"] == len(client.get("/api/review/queue").json())


def test_stats_counts_always_agree(client):
    _assert_counts_agree(client)
    for sid in ("S1", "S3", "S4", "S6", "S1"):  # S1 twice: a duplicate submission is still one document
        _demo(client, sid)
        _assert_counts_agree(client)
    data = _pdf("INVOICE 999 unreadable twice")
    _upload(client, data)
    _upload(client, data)
    _assert_counts_agree(client)
    inv = next(q["invoice_id"] for q in client.get("/api/review/queue").json() if q["can_approve"])
    client.post(f"/api/review/{inv}", json=_body())
    _assert_counts_agree(client)


# ---- exact re-uploads: plain wording, and never read twice -------------------------------------------
def test_duplicate_message_never_prints_none_or_a_lone_dash(client):
    data = _pdf("INVOICE 4242 nobody can read")
    first = _upload(client, data, "first.pdf")
    second = _upload(client, data, "second.pdf")
    msg = next(r for r in second["rules"] if r["code"] == "R13")["message"]
    assert "the earlier copy has not been read yet" in msg
    assert "None" not in msg and "–" not in msg and "dated" not in msg
    assert f"run #{first['run']['id']}" in msg


def test_duplicate_message_shows_only_the_facts_it_has():
    from app.pipeline.rules import _earlier_facts
    assert _earlier_facts({"invoice_date": "2026-11-02", "total": "1180.00"}).startswith(" (dated 2026-11-02, total ")
    assert _earlier_facts({"invoice_date": None, "total": "1180.00"}).startswith(" (total ")
    assert _earlier_facts({"invoice_date": "2026-11-02", "total": None}) == " (dated 2026-11-02)"
    assert _earlier_facts({"invoice_date": None, "total": ""}) == "; the earlier copy has not been read yet"


def test_exact_reupload_skips_extraction_and_reuses_the_earlier_fields(client, monkeypatch):
    from pathlib import Path

    from app.pipeline import runner

    calls = []
    real = runner.extract_with_cache
    monkeypatch.setattr(runner, "extract_with_cache", lambda *a, **k: calls.append(a) or real(*a, **k))

    first = _demo(client, "S1")
    assert len(calls) == 1
    data = (Path(__file__).resolve().parents[1] / "demo_invoices" / "S1_happy-path.pdf").read_bytes()
    second = _upload(client, data, "same-again.pdf")
    assert len(calls) == 1, "the extractor (Gemini) was called for a file already on record"

    run = second["run"]
    assert run["decision"] == "REJECTED"
    assert run["invoice_no"] == first["run"]["invoice_no"] and run["total"] == first["run"]["total"]
    assert second["invoice"]["total"] == first["invoice"]["total"]
    assert run["summary"].startswith(
        "Rejected: Apex Office Supplies Pvt Ltd invoice AOS/2026/1187 for ₹99,120.00. This is the exact same file as ")
    assert "Unknown vendor" not in run["summary"] and "(no number)" not in run["summary"]
    r00 = next(r for r in second["rules"] if r["code"] == "R00")
    assert r00["severity"] == "INFO" and r00["title"] == "Not read again"
    r13 = next(r for r in second["rules"] if r["code"] == "R13")
    assert r13["severity"] == "BLOCK" and "dated " in r13["message"] and "None" not in r13["message"]
