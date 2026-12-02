"""Live extraction when Gemini is busy: back-off and fallback, a hard time cap, an honest "busy" message,
and "Try reading again". Gemini is mocked and the clock is fake, so nothing waits and nothing hits the network."""
import io
import time
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from google.genai import errors
from reportlab.pdfgen import canvas

from app.config import settings
from app.main import app
from app.pipeline.extract import base, gemini
from app.pipeline.decide import BUSY_ACTION
from app.schemas import ExtractedInvoice

READING = ExtractedInvoice(vendor_name="Brand New Traders", invoice_number="BNT-77", invoice_date="2026-11-20",
                           currency="INR", subtotal="1000.00", total="1180.00")


def busy(code=503):
    return errors.ServerError(code, {"error": {"code": code, "message": "The model is overloaded.",
                                               "status": "UNAVAILABLE"}})


class FakeGemini:
    """Stands in for the network: plays back a script of outcomes and keeps a fake clock."""

    def __init__(self, script, call_seconds=0.5):
        self.script = list(script)
        self.call_seconds = call_seconds
        self.clock = 0.0
        self.calls = []  # (model, timeout_s)
        self.waits = []

    def call(self, model, timeout_s, _contents):
        self.calls.append((model, timeout_s))
        self.clock += min(self.call_seconds, timeout_s)
        outcome = self.script.pop(0) if self.script else busy()
        if isinstance(outcome, Exception):
            raise outcome
        return SimpleNamespace(parsed=outcome, text=None)

    def sleep(self, s):
        self.waits.append(s)
        self.clock += s


@pytest.fixture()
def fake_gemini(monkeypatch):
    def install(script, call_seconds=0.5):
        fake = FakeGemini(script, call_seconds)
        monkeypatch.setattr(gemini, "_call", fake.call)
        monkeypatch.setattr(gemini, "_sleep", fake.sleep)
        monkeypatch.setattr(gemini, "_now", lambda: fake.clock)
        monkeypatch.setattr(settings, "extractor", "gemini")
        monkeypatch.setattr(settings, "gemini_api_key", "test-key")
        monkeypatch.setattr(settings, "anthropic_api_key", "")  # Claude skipped, as on Render today
        monkeypatch.setattr(settings, "gemini_models", ["primary-flash", "fallback-flash"])
        return fake
    return install


def _pdf(tmp_path, label):
    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 720, f"INVOICE {label} from Brand New Traders. Total 1,180.00")  # unique => no cache hit
    c.save()
    p = tmp_path / f"{label}.pdf"
    p.write_bytes(buf.getvalue())
    return p


def _wait(c, rid):
    for _ in range(400):
        d = c.get(f"/api/runs/{rid}").json()
        if d["run"]["status"] == "completed":
            return d
        time.sleep(0.05)
    raise AssertionError("run did not finish")


def _upload(c, path):
    rid = c.post("/api/runs", files={"file": (path.name, path.read_bytes(), "application/pdf")}).json()["run_id"]
    return _wait(c, rid)


# --- the extractor itself -------------------------------------------------------------------------------------
def test_503_then_success_backs_off_and_reads(fake_gemini, tmp_path):
    fake = fake_gemini([busy(503), READING])
    x = gemini.GeminiExtractor().extract(_pdf(tmp_path, "unit-ok"), "h")
    assert x.invoice_number == "BNT-77"
    assert [m for m, _ in fake.calls] == ["primary-flash", "primary-flash"]
    assert len(fake.waits) == 1 and 1.6 <= fake.waits[0] <= 2.4  # ~2 s, with jitter


def test_falls_back_to_the_next_model(fake_gemini, tmp_path):
    fake = fake_gemini([busy(503), busy(429), READING])
    assert gemini.GeminiExtractor().extract(_pdf(tmp_path, "unit-fb"), "h").invoice_number == "BNT-77"
    assert [m for m, _ in fake.calls] == ["primary-flash", "primary-flash", "fallback-flash"]
    assert 1.6 <= fake.waits[0] <= 2.4 and 4.0 <= fake.waits[1] <= 6.0  # ~2 s, then ~5 s


def test_all_busy_stops_within_the_time_cap(fake_gemini, tmp_path):
    # every call hangs until the 20 s timeout (like the 504 DEADLINE_EXCEEDED on Render), then fails
    fake = fake_gemini([busy(504)] * 10, call_seconds=settings.llm_timeout_s)
    with pytest.raises(base.ExtractorBusy):
        gemini.GeminiExtractor().extract(_pdf(tmp_path, "unit-cap"), "h")
    assert fake.clock <= gemini.TOTAL_BUDGET_S
    assert all(t <= settings.llm_timeout_s for _, t in fake.calls)


def test_a_bad_request_is_not_retried(fake_gemini, tmp_path):
    fake = fake_gemini([errors.ClientError(400, {"error": {"code": 400, "message": "bad", "status": "INVALID"}})])
    with pytest.raises(errors.ClientError):
        gemini.GeminiExtractor().extract(_pdf(tmp_path, "unit-400"), "h")
    assert len(fake.calls) == 1 and fake.waits == []


def test_gemini_models_env_sets_the_order(monkeypatch):
    from app import config

    monkeypatch.setenv("GEMINI_MODELS", " model-a , model-b,model-a ")
    assert config.Settings().gemini_models == ["model-a", "model-b"]
    monkeypatch.delenv("GEMINI_MODELS")
    monkeypatch.setenv("GEMINI_MODEL", "m1")
    monkeypatch.setenv("GEMINI_FALLBACK_MODEL", "m2")
    assert config.Settings().gemini_models == ["m1", "m2"]  # unset: same behaviour as before
    assert gemini.attempt_plan(["m1", "m2"]) == ["m1", "m1", "m2"]


# --- through the pipeline and the API ---------------------------------------------------------------------------
def test_busy_service_says_busy_not_unreadable(session, fake_gemini, tmp_path):
    fake_gemini([busy(503)] * 10)
    with TestClient(app) as c:
        d = _upload(c, _pdf(tmp_path, "api-busy"))
        assert d["run"]["decision"] == "NEEDS_REVIEW"
        assert "busy" in d["stages"]["extract"]["detail"] and d["stages"]["extract"]["payload"]["busy"] is True
        assert d["rules"][0]["title"] == "AI reading service busy"
        assert "busy" in d["run"]["summary"] and "unreadable" not in d["run"]["summary"].lower()
        assert d["run"]["next_action"] == BUSY_ACTION
        card = next(q for q in c.get("/api/review/queue").json() if q["run_id"] == d["run"]["id"])
        assert "busy" in card["summary"] and card["next_action"] == BUSY_ACTION
        assert d["can_retry"] is True


def test_retry_rereads_and_replaces_the_failed_queue_item(session, fake_gemini, tmp_path):
    fake = fake_gemini([busy(503)] * 3)
    with TestClient(app) as c:
        old = _upload(c, _pdf(tmp_path, "api-retry"))
        old_id = old["run"]["id"]
        assert any(q["run_id"] == old_id for q in c.get("/api/review/queue").json())

        fake.script = [READING]  # the service has recovered
        r = c.post(f"/api/runs/{old_id}/retry")
        assert r.status_code == 200
        new = _wait(c, r.json()["run_id"])
        assert new["run"]["retry_of"] == old_id
        assert new["stages"]["extract"]["status"] == "stage_completed"
        assert "R00" not in [x["code"] for x in new["rules"] if x["severity"] != "PASS"]
        assert not any(x["code"] == "R13" and x["severity"] == "BLOCK" for x in new["rules"])  # not its own duplicate

        queue_runs = [q["run_id"] for q in c.get("/api/review/queue").json()]
        assert old_id not in queue_runs
        old_after = c.get(f"/api/runs/{old_id}").json()
        assert old_after["invoice"]["status"] == "superseded" and old_after["can_retry"] is False
        assert old_after["events"][-1]["status"] == "superseded"  # on the old run's audit trail

        assert c.post(f"/api/runs/{old_id}/retry").status_code == 409  # already replaced
        inv = old_after["invoice"]["id"]
        r = c.post(f"/api/review/{inv}", json={"action": "approve", "reason": "keyed in by hand"})
        assert r.status_code == 409 and "newer reading" in r.json()["detail"]


def test_retry_is_only_for_failed_readings(session):
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        from tests.test_api import _demo

        ok = _demo(c, "S1")
        r = c.post(f"/api/runs/{ok['run']['id']}/retry")
        assert r.status_code == 409 and "failed" in r.json()["detail"]
        assert c.post("/api/runs/999999/retry").status_code == 404
