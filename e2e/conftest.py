"""End-to-end UI tests against a running Folia server (default http://localhost:8000, or FOLIA_URL).

Run: start the app (uvicorn app.main:app), then from the repo root
    backend/.venv/Scripts/python -m pytest e2e -q
They reset the demo data first, so do not point them at data you want to keep.
"""
import json
import os
import urllib.error
import urllib.request

import pytest
from playwright.sync_api import sync_playwright

BASE = os.environ.get("FOLIA_URL", "http://localhost:8000").rstrip("/")
DESKTOP = {"width": 1440, "height": 800}
MOBILE = {"width": 390, "height": 844}


def api(path: str, method: str = "GET"):
    req = urllib.request.Request(BASE + path, method=method, data=b"" if method == "POST" else None)
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read() or b"null")


def pytest_collection_modifyitems(items):
    try:
        api("/api/health")
    except (urllib.error.URLError, OSError):
        skip = pytest.mark.skip(reason=f"Folia is not running at {BASE}")
        for item in items:
            item.add_marker(skip)


@pytest.fixture(scope="session")
def browser():
    with sync_playwright() as p:
        b = p.chromium.launch(args=["--use-gl=swiftshader", "--enable-webgl", "--ignore-gpu-blocklist"])
        yield b
        b.close()


class Page:
    """A page plus the console and page errors it collected."""

    def __init__(self, page):
        self.page = page
        self.errors: list[str] = []
        page.on("pageerror", lambda e: self.errors.append(f"pageerror: {e}"))
        page.on("console", lambda m: m.type == "error" and self.errors.append(f"console: {m.text}"))

    def go(self, path: str, settle_ms: int = 1200):
        self.page.goto(BASE + path)
        self.page.wait_for_timeout(settle_ms)
        return self.page


def _context(browser, viewport, *, intro=False, reduced=False, mobile=False):
    ctx = browser.new_context(viewport=viewport, reduced_motion="reduce" if reduced else "no-preference",
                              is_mobile=mobile, has_touch=mobile)
    if not intro:
        ctx.add_init_script("sessionStorage.setItem('folia:intro-seen','1')")
    return ctx


@pytest.fixture()
def desktop(browser):
    ctx = _context(browser, DESKTOP)
    yield Page(ctx.new_page())
    ctx.close()


@pytest.fixture()
def mobile(browser):
    ctx = _context(browser, MOBILE, mobile=True)
    yield Page(ctx.new_page())
    ctx.close()


@pytest.fixture()
def make_context(browser):
    made = []

    def make(**kw):
        ctx = _context(browser, kw.pop("viewport", DESKTOP), **kw)
        made.append(ctx)
        return ctx

    yield make
    for c in made:
        c.close()
