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


class Settings:
    def __init__(self) -> None:
        self.data_dir = Path(os.getenv("DATA_DIR", str(BACKEND_DIR / "data")))
        self.db_path = Path(os.getenv("DB_PATH", str(self.data_dir / "folia.db")))
        self.uploads_dir = self.data_dir / "uploads"
        self.fixtures_dir = BACKEND_DIR / "fixtures" / "extractions"
        self.live_fixtures_dir = BACKEND_DIR / "fixtures" / "live"
        self.demo_dir = BACKEND_DIR / "demo_invoices"
        self.policy_path = Path(os.getenv("POLICY_PATH", str(BACKEND_DIR / "app" / "policy.yaml")))
        self.frontend_dist = Path(os.getenv("FRONTEND_DIST", str(ROOT_DIR / "frontend" / "dist")))

        # Extraction: gemini | claude | fixture. A fallback chain is always applied.
        self.extractor = os.getenv("EXTRACTOR", "gemini").strip().lower()
        self.gemini_api_key = os.getenv("GEMINI_API_KEY") or os.getenv("GOOGLE_API_KEY") or ""
        self.gemini_model = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
        self.anthropic_api_key = os.getenv("ANTHROPIC_API_KEY", "")
        self.claude_model = os.getenv("CLAUDE_MODEL", "claude-sonnet-5-5")
        # Committed ground-truth fixtures are consulted before any live call (demo stability).
        self.use_fixture_cache = _bool("USE_FIXTURE_CACHE", True)
        # Optional LLM rephrasing of rule results. Template summary is always the fallback.
        self.llm_summary = _bool("LLM_SUMMARY", False)
        self.llm_timeout_s = float(os.getenv("LLM_TIMEOUT_S", "60"))

        as_of = os.getenv("AS_OF_DATE", "").strip()
        self.as_of_date: date | None = date.fromisoformat(as_of) if as_of else None
        delay = os.getenv("STAGE_DELAY_MS", "").strip()
        self.stage_delay_ms_override: int | None = int(delay) if delay else None

        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.uploads_dir.mkdir(parents=True, exist_ok=True)

    def today(self) -> date:
        return self.as_of_date or date.today()


settings = Settings()
