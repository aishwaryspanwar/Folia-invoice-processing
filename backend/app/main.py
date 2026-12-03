"""Folia FastAPI app. Serves the API and the built React SPA from one process."""
from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlmodel import Session, text

from .api import data, demo, review, runs
from .config import settings
from .db import engine, init_db
from .pipeline.extract.cache import active_extractor_label
from .policy import get_policy
from .seed import ensure_seeded

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("folia")

VERSION = "1.0.0"
CACHE_EPOCH = "2"  # bump to force every browser to drop its cached copy of the app once


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    init_db()
    get_policy()  # fail fast on a malformed policy.yaml
    with Session(engine) as s:
        if ensure_seeded(s):
            log.info("seeded demo master data")
        # any run left mid-flight by a restart is marked failed, never silently lost
        s.exec(text("UPDATE run SET status='failed' WHERE status IN ('queued','running')"))  # type: ignore[call-overload]
        s.commit()
    log.info("extractor chain head: %s (EXTRACTOR=%s)", active_extractor_label(), settings.extractor)
    yield


app = FastAPI(title="Folia: Invoice Processing Agent", version=VERSION, lifespan=lifespan)
app.include_router(runs.router)
app.include_router(review.router)
app.include_router(data.router)
app.include_router(demo.router)


@app.middleware("http")
async def cache_policy(request: Any, call_next: Any) -> Any:
    """API data and the SPA shell must never be served stale (run ids restart after a demo reset, and a
    cached index.html would pin users to an old build). Hashed /assets/* files are safe to cache forever."""
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/assets/"):
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    elif path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
    elif not path.rsplit("/", 1)[-1].count("."):
        # the SPA shell: keep a copy but revalidate every time, so a new build always replaces it
        response.headers["Cache-Control"] = "no-cache"
        # One-time purge for browsers that cached the shell before these headers existed: the first page load
        # without the marker cookie clears the HTTP cache (not cookies or storage). Page loads only, so if a
        # browser refuses the cookie (e.g. inside the Hugging Face iframe) API calls and assets stay cached.
        if request.cookies.get("folia_cache") != CACHE_EPOCH:
            response.headers["Clear-Site-Data"] = '"cache"'
            https = request.url.scheme == "https"
            response.set_cookie("folia_cache", CACHE_EPOCH, max_age=31536000, httponly=True,
                                samesite="none" if https else "lax", secure=https)
    return response


@app.get("/api/health")
def health() -> dict[str, Any]:
    with Session(engine) as s:
        s.exec(text("SELECT 1"))  # type: ignore[call-overload]
    return {
        "status": "ok", "version": VERSION, "extractor": active_extractor_label(),
        "extractor_setting": settings.extractor, "gemini_configured": bool(settings.gemini_api_key),
        "gemini_model": settings.gemini_model, "claude_configured": bool(settings.anthropic_api_key),
        "fixtures": len(list(settings.fixtures_dir.glob("*.json"))), "as_of": settings.today().isoformat(),
    }


@app.exception_handler(Exception)
async def unhandled(_req: Any, exc: Exception) -> JSONResponse:
    log.exception("unhandled error: %s", exc)
    return JSONResponse({"detail": "Internal error. See the server logs"}, status_code=500)


# ---- SPA ------------------------------------------------------------------------------------
dist: Path = settings.frontend_dist
if (dist / "assets").exists():
    app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")


@app.get("/{full_path:path}", include_in_schema=False)
def spa(full_path: str) -> FileResponse:
    if full_path.startswith("api/"):
        raise HTTPException(404, "Not found")
    candidate = (dist / full_path).resolve()
    if full_path and candidate.is_file() and dist.resolve() in candidate.parents:
        return FileResponse(candidate)
    # a missing file (favicon.ico, an old chunk) is a 404, never the app page served as an image or script
    if "." in full_path.rsplit("/", 1)[-1]:
        raise HTTPException(404, "Not found")
    index = dist / "index.html"
    if not index.exists():
        raise HTTPException(404, "Frontend not built. Run `npm run build` in /frontend")
    return FileResponse(index)
