"""Folia end to end, in the order a reviewer would click through it. Desktop 1440x800 and mobile 390x844."""
import re
import uuid
from pathlib import Path

import pytest
from playwright.sync_api import expect

from conftest import BASE, MOBILE, api

ROOT = Path(__file__).resolve().parents[1]
DEMO_PDF = ROOT / "backend" / "demo_invoices" / "S1_happy-path.pdf"
PAGES = ["/", "/dashboard", "/review", "/ledger", "/policy"]
REASON = "Checked with the vendor by phone; amounts confirmed."


def _check_section(page):
    page.goto(BASE + "/#check")
    page.wait_for_timeout(1500)
    return page.locator("#check")


# ---- demo controls: reset, then run all nine ---------------------------------------------------------
def test_reset_demo_data_and_run_all_scenarios(desktop):
    page = desktop.page
    check = _check_section(page)
    check.get_by_role("button", name="Reset demo data").click()
    page.get_by_role("button", name="Reset everything").click()
    expect(page.get_by_text("Demo data reset")).to_be_visible(timeout=15_000)

    check.get_by_role("button", name="Run all scenarios").click()
    page.get_by_role("button", name="Reset & run all").click()
    expect(check.get_by_text("9/9")).to_be_visible(timeout=90_000)
    assert not desktop.errors, desktop.errors


# ---- every route, both sizes -----------------------------------------------------------------------
@pytest.mark.parametrize("size", ["desktop", "mobile"])
def test_every_route_loads_without_console_errors(request, size):
    p = request.getfixturevalue(size)
    run_id = api("/api/runs?page_size=1")["items"][0]["id"]
    for path in [*PAGES, f"/runs/{run_id}"]:
        page = p.go(path, 1500)
        expect(page.locator("main")).to_be_visible()
    page = p.go("/no-such-page")
    expect(page.get_by_text("Page not found")).to_be_visible()
    assert not p.errors, p.errors


# ---- intro ----------------------------------------------------------------------------------------
def test_intro_plays_once_per_session_and_skip_works(make_context):
    page = make_context(intro=True).new_page()
    page.goto(BASE + "/")
    tile = page.locator("[data-tile]")
    expect(tile).to_be_visible(timeout=5000)
    page.locator("[data-skip]").click()
    expect(tile).to_have_count(0, timeout=3000)
    page.reload()
    page.wait_for_timeout(800)
    expect(page.locator("[data-tile]")).to_have_count(0)  # same tab: not again


def test_reduced_motion_skips_the_intro(make_context):
    page = make_context(intro=True, reduced=True).new_page()
    page.goto(BASE + "/")
    page.wait_for_timeout(800)
    expect(page.locator("[data-tile]")).to_have_count(0)
    expect(page.get_by_role("heading", level=1)).to_be_visible()


# ---- upload through the drop zone ----------------------------------------------------------------------
def test_upload_shows_the_loader_then_a_decision(desktop):
    page = desktop.go("/")
    page.locator("input[type=file]").set_input_files(str(DEMO_PDF))
    page.wait_for_url(re.compile(r"/runs/\d+"), timeout=15_000)
    expect(page.locator("[role=status] canvas")).to_be_visible(timeout=5000)  # the numeric tunnel loader
    expect(page.get_by_text("Decided")).to_be_visible(timeout=60_000)
    expect(page.locator("[role=status] canvas")).to_have_count(0)
    assert not desktop.errors, desktop.errors


# ---- review --------------------------------------------------------------------------------------
def _waiting(page) -> int:
    return page.locator("[data-item]").count()


def _badge(page) -> int:
    t = page.locator("header nav a[href='/review'] span.tnum").text_content() if \
        page.locator("header nav a[href='/review'] span.tnum").count() else "0"
    return int(t or 0)


def test_review_details_dialog_validation_and_approve(desktop):
    page = desktop.go("/review", 1800)
    card = page.locator("[data-item]:has([data-approve])").first
    card.get_by_role("button", name="Details").click()
    expect(card.get_by_role("button", name="Details")).to_have_attribute("aria-expanded", "true")
    expect(card.locator("[id] [data-line]").first).to_be_visible()
    page.keyboard.press("Escape")  # Esc closes the drawer
    expect(card.get_by_role("button", name="Details")).to_have_attribute("aria-expanded", "false")

    before, badge = _waiting(page), _badge(page)
    card.locator("[data-approve]").click()
    page.locator("textarea#reason").fill("ok")
    # the button is aria-disabled until the reason is long enough, but pressing it still explains why
    page.get_by_role("button", name="Approve & consume PO balance").click(force=True)
    expect(page.get_by_role("alert")).to_contain_text("at least 5")  # short reason blocked
    expect(page.get_by_role("dialog")).to_be_visible()
    page.locator("textarea#reason").fill(REASON)
    page.get_by_role("button", name="Approve & consume PO balance").click()
    expect(page.get_by_text("Invoice approved")).to_be_visible(timeout=10_000)
    expect(page.locator("[data-item]")).to_have_count(before - 1, timeout=10_000)
    page.wait_for_timeout(16_000)  # the nav badge polls every 15 s
    assert _badge(page) == badge - 1


def test_escape_closes_the_review_dialog(desktop):
    page = desktop.go("/review", 1500)
    page.locator("[data-approve]").first.click()
    expect(page.get_by_role("dialog")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.get_by_role("dialog")).to_have_count(0)


def test_unreadable_invoice_has_no_approve_button(desktop):
    page = desktop.go("/")
    page.locator("input[type=file]").set_input_files(
        {"name": "broken.pdf", "mimeType": "application/pdf",
         # unique bytes every run: the same file twice would (rightly) be rejected as a duplicate
         "buffer": b"%PDF-1.4 not really a pdf " + uuid.uuid4().hex.encode()})
    page.wait_for_url(re.compile(r"/runs/(\d+)"), timeout=15_000)
    run_id = int(re.search(r"/runs/(\d+)", page.url).group(1))
    for _ in range(120):
        detail = api(f"/api/runs/{run_id}")
        if detail["run"]["status"] == "completed":
            break
        page.wait_for_timeout(500)
    inv = detail["invoice"]["id"]
    page = desktop.go("/review", 1500)
    card = page.locator(f"[data-invoice-id='{inv}']")
    expect(card).to_be_visible()
    expect(card.get_by_text("Unread")).to_be_visible()
    expect(card.locator("[data-approve]")).to_have_count(0)
    expect(card.get_by_role("button", name="Reject")).to_be_visible()
    expect(card.get_by_text("so it can't be approved")).to_be_visible()


# ---- dashboard -----------------------------------------------------------------------------------
def test_dashboard_filters_and_search(desktop):
    page = desktop.go("/dashboard", 2000)
    rows = page.locator("[data-row]")
    total = rows.count()
    assert total > 0
    group = page.get_by_role("radiogroup")
    for label in ["Approved", "With note", "Review", "Rejected", "All"]:
        group.get_by_role("radio", name=label, exact=True).click()
        page.wait_for_timeout(700)
        assert rows.count() <= total
    page.get_by_placeholder("Search runs").fill("Apex")
    page.wait_for_timeout(900)
    assert rows.count() > 0 and all("Apex" in t for t in rows.all_inner_texts())
    page.get_by_placeholder("Search runs").fill("zzzz-no-such-vendor")
    expect(page.get_by_text("No runs match")).to_be_visible(timeout=5000)


# ---- ledger --------------------------------------------------------------------------------------
def test_ledger_toggle_and_expanders(desktop):
    page = desktop.go("/ledger", 1800)
    group = page.get_by_role("radiogroup")
    active = page.locator("[data-po]").count()
    group.get_by_role("radio", name="All POs").click()
    page.wait_for_timeout(600)
    assert page.locator("[data-po]").count() >= active
    group.get_by_role("radio", name="Open & over-billed").click()
    page.wait_for_timeout(600)
    assert page.locator("[data-po]").count() == active
    toggle = page.locator("[data-po] button[aria-expanded]").first
    toggle.click()
    expect(toggle).to_have_attribute("aria-expanded", "true")


# ---- keyboard --------------------------------------------------------------------------------------
@pytest.mark.parametrize("path", PAGES)
def test_focus_ring_is_visible_while_tabbing(desktop, path):
    page = desktop.go(path)
    for _ in range(12):
        page.keyboard.press("Tab")
        ring = page.evaluate("""() => { const e = document.activeElement; if (!e || e === document.body) return true;
            const cs = getComputedStyle(e); return cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 }""")
        assert ring, f"no focus ring on {page.evaluate('document.activeElement.outerHTML.slice(0,120)')}"


# ---- mobile ----------------------------------------------------------------------------------------
def test_mobile_layout(mobile):
    for path in PAGES:
        page = mobile.go(path, 1500)
        assert page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth") <= 0, path
        small = page.evaluate("""() => [...document.querySelectorAll('main button, header nav a')]
            .filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.height < 44
              && !e.closest('[aria-hidden=true], .tap-area, td, [role=status]') && getComputedStyle(e).visibility !== 'hidden' })
            .map(e => (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 30) + ':' + Math.round(e.getBoundingClientRect().height))""")
        assert not small, f"{path}: targets under 44px: {small}"
    page = mobile.go("/")
    page.locator("header nav").get_by_role("link", name="Dashboard").click()
    page.wait_for_url("**/dashboard")
    page = mobile.go("/", 1500)
    lefts = {round(b["x"]) for b in (c.bounding_box() for c in page.locator("[data-card]").all()[:3]) if b}
    assert len(lefts) == 1  # demo cards stack in one column
    assert not mobile.errors, mobile.errors


def test_mobile_viewport_is_390_wide(mobile):
    assert mobile.page.viewport_size == MOBILE


# ---- XSS ------------------------------------------------------------------------------------------
def test_html_in_a_review_reason_renders_as_text(desktop):
    page = desktop.go("/review", 1500)
    card = page.locator("[data-item]:has([data-approve])").first
    inv = card.get_attribute("data-invoice-id")
    evil = '<img src=x onerror="window.__xss=1"> <script>window.__xss=2</script> checked'
    card.locator("[data-approve]").click()
    page.locator("textarea#reason").fill(evil)
    page.get_by_role("button", name="Approve & consume PO balance").click()
    expect(page.get_by_text("Invoice approved")).to_be_visible(timeout=10_000)
    run_id = next(r["id"] for r in api("/api/runs?page_size=200")["items"] if str(r["invoice_id"]) == inv)
    page = desktop.go(f"/runs/{run_id}", 1500)
    page.get_by_role("tab", name=re.compile("Audit timeline")).click()
    page.mouse.wheel(0, 3000)
    page.wait_for_timeout(1200)
    expect(page.get_by_text("onerror", exact=False).first).to_be_attached()  # shown as text
    assert page.evaluate("window.__xss") is None
