"""API level: upload validation, PO balance changes only on approval, review needs a reason, SSE replays."""
import time
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.db import engine
from app.main import app
from app.models import PurchaseOrder


def _po_remaining(number):
    with Session(engine) as s:
        po = s.exec(select(PurchaseOrder).where(PurchaseOrder.po_number == number)).one()
        return Decimal(po.total) - Decimal(po.billed_amount)


def _demo(client, sid):
    rid = client.post(f"/api/runs/demo/{sid}").json()["run_id"]
    for _ in range(400):
        if client.get(f"/api/runs/{rid}").json()["run"]["status"] == "completed":
            break
        time.sleep(0.05)
    return client.get(f"/api/runs/{rid}").json()


def test_health_and_reference_data(session):
    with TestClient(app) as c:
        assert c.get("/api/health").json()["status"] == "ok"
        assert len(c.get("/api/vendors").json()) == 8
        assert any(p["po_number"] == "PO-1042" for p in c.get("/api/pos").json())
        pol = c.get("/api/policy").json()
        assert len(pol["rules"]) == 17 and "tolerance" in pol["raw_yaml"]
        assert len(c.get("/api/demo/invoices").json()) == 9


def test_garbage_pdf_is_described_plainly(session):
    with TestClient(app) as cl:
        rid = cl.post("/api/runs", files={"file": ("bad.pdf", b"%PDF-1.4 garbage", "application/pdf")}).json()["run_id"]
        for _ in range(400):
            d = cl.get(f"/api/runs/{rid}").json()
            if d["run"]["status"] == "completed":
                break
            time.sleep(0.05)
        assert d["run"]["decision"] == "NEEDS_REVIEW"
        assert d["stages"]["ingest"]["detail"].startswith("Could not open this as a PDF")
        assert "page(s)" not in d["stages"]["ingest"]["detail"]


def test_upload_rejects_non_pdf(session):
    with TestClient(app) as c:
        r = c.post("/api/runs", files={"file": ("x.txt", b"hello", "text/plain")})
        assert r.status_code == 415


def test_unknown_pdf_without_extractors_degrades_to_review(session):
    import io

    from reportlab.pdfgen import canvas

    buf = io.BytesIO()
    c = canvas.Canvas(buf)
    c.drawString(72, 720, "INVOICE 777 from a vendor we have never seen. Total 1,234.00")
    c.save()
    with TestClient(app) as cl:
        rid = cl.post("/api/runs", files={"file": ("new.pdf", buf.getvalue(), "application/pdf")}).json()["run_id"]
        for _ in range(400):
            d = cl.get(f"/api/runs/{rid}").json()
            if d["run"]["status"] == "completed":
                break
            time.sleep(0.05)
        assert d["run"]["decision"] == "NEEDS_REVIEW"
        assert [r["code"] for r in d["rules"]] == ["R00"]
        assert d["stages"]["extract"]["status"] == "stage_failed"
        assert d["stages"]["extract"]["detail"].startswith("Couldn't read this file")  # plain words, no raw errors
        assert "GEMINI_API_KEY" not in d["stages"]["extract"]["detail"]
        assert d["stages"]["verify"]["status"] == "stage_skipped"
        assert any(x["invoice_id"] == d["invoice"]["id"] for x in cl.get("/api/review/queue").json())


def test_held_invoice_does_not_consume_balance_until_approved(session):
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        assert _demo(c, "S3")["run"]["decision"] == "APPROVED"
        assert _po_remaining("PO-1042") == Decimal("40000.00")
        d = _demo(c, "S4")
        assert d["run"]["decision"] == "NEEDS_REVIEW"
        assert _po_remaining("PO-1042") == Decimal("40000.00")
        inv_id = d["invoice"]["id"]
        assert c.post(f"/api/review/{inv_id}", json={"action": "approve", "reason": ""}).status_code == 422
        assert any(x["invoice_id"] == inv_id for x in c.get("/api/review/queue").json())
        r = c.post(f"/api/review/{inv_id}",
                   json={"action": "approve", "reason": "PO amendment A-12 approved by procurement"})
        assert r.status_code == 200 and r.json()["billing"]["applied"]
        assert _po_remaining("PO-1042") == Decimal("-10000.00")
        assert c.post(f"/api/review/{inv_id}", json={"action": "approve", "reason": "again please"}).status_code == 409
        detail = c.get(f"/api/runs/{d['run']['id']}").json()
        assert detail["reviews"][0]["action"] == "approve"
        assert detail["events"][-1]["stage"] == "review"


def test_reject_leaves_balance(session):
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        d = _demo(c, "S6")
        before = _po_remaining("PO-4120")
        r = c.post(f"/api/review/{d['invoice']['id']}",
                   json={"action": "reject", "reason": "Vendor confirmed they did not change bank"})
        assert r.status_code == 200
        assert _po_remaining("PO-4120") == before


def test_sse_replays_all_events(session):
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        d = _demo(c, "S1")
        with c.stream("GET", f"/api/runs/{d['run']['id']}/stream") as resp:
            body = "".join(resp.iter_text())
        assert "run_started" in body and "run_completed" in body
        assert body.count("stage_completed") == 10
        assert c.get(f"/api/runs/{d['run']['id']}/file").headers["content-type"] == "application/pdf"


def test_stats_and_list(session):
    with TestClient(app) as c:
        c.post("/api/demo/reset")
        _demo(c, "S1")
        _demo(c, "S9")
        st = c.get("/api/stats").json()
        assert st["total_runs"] == 2 and st["approved"] == 1 and st["rejected"] == 1
        assert c.get("/api/runs?decision=REJECTED").json()["total"] == 1
