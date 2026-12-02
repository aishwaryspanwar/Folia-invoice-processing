"""Environment-driven settings. Everything has a safe default so the app runs offline."""
from __future__ import annotations

import os
from datetime import date
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BACKEND_DIR.parent

load_dotenv(ROOT_DIR / ".env")
load_dotenv(BACKEND_DIR / ".env")


def _bool(name: str, default: bool) -> bool:
    v = os.getenv(name)
    if v is None or v == "":
        return default
    return v.strip().lower() in {"1", "true", "yes", "on"}


def _env(name: str, default: str) -> str:
    """os.getenv, but an empty value (e.g. `DB_PATH=` copied from .env.example) means "use the default"."""
    v = os.getenv(name)
    return v.strip() if v and v.strip() else default


class Settings:
    def __init__(self) -> None:
        self.data_dir = Path(_env("DATA_DIR", str(BACKEND_DIR / "data")))
        self.db_path = Path(_env("DB_PATH", str(self.data_dir / "folia.db")))
        self.uploads_dir = self.data_dir / "uploads"
        self.fixtures_dir = BACKEND_DIR / "fixtures" / "extractions"
        self.live_fixtures_dir = BACKEND_DIR / "fixtures" / "live"
        self.demo_dir = BACKEND_DIR / "demo_invoices"
        self.policy_path = Path(_env("POLICY_PATH", str(BACKEND_DIR / "app" / "policy.yaml")))
        self.frontend_dist = Path(_env("FRONTEND_DIST", str(ROOT_DIR / "frontend" / "dist")))

        # Extraction: gemini | claude | fixture. A fallback chain is always applied.
        self.extractor = _env("EXTRACTOR", "gemini").strip().lower()
        self.gemini_api_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or ""
        self.gemini_model = _env("GEMINI_MODEL", "gemini-3.8-flash")
        self.gemini_fallback_model = _env("GEMINI_FALLBACK_MODEL", "gemini-3.6-flash")
        # GEMINI_MODELS="a,b,c" tries those models in order (switchable from the host's env settings);
        # unset, it is GEMINI_MODEL then GEMINI_FALLBACK_MODEL, as before.
        listed = [m.strip() for m in _env("GEMINI_MODELS", "").split(",") if m.strip()]
        self.gemini_models: list[str] = list(dict.fromkeys(
            listed or [m for m in (self.gemini_model, self.gemini_fallback_model) if m]))
        self.anthropic_api_key = _env("ANTHROPIC_API_KEY", "")
        self.claude_model = _env("CLAUDE_MODEL", "claude-sonnet-5-5")
        # Committed ground-truth fixtures are consulted before any live call (demo stability).
        self.use_fixture_cache = _bool("USE_FIXTURE_CACHE", True)
        # Optional LLM rephrasing of rule results. Template summary is always the fallback.
        self.llm_summary = _bool("LLM_SUMMARY", False)
        # per call; a busy model fails fast so the retries and the fallback get a turn
        self.llm_timeout_s = float(_env("LLM_TIMEOUT_S", "20"))

        as_of = _env("AS_OF_DATE", "").strip()
        self.as_of_date: date | None = date.fromisoformat(as_of) if as_of else None
        delay = _env("STAGE_DELAY_MS", "").strip()
        self.stage_delay_ms_override: int | None = int(delay) if delay else None

        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.uploads_dir.mkdir(parents=True, exist_ok=True)

    def today(self) -> date:
        return self.as_of_date or date.today()


settings = Settings()
