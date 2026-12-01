"""Test isolation: temp DB, offline fixture extractor, frozen 'today', no stage delay."""
import os
import tempfile

_TMP = tempfile.mkdtemp(prefix="folia-test-")
os.environ["DATA_DIR"] = _TMP
os.environ["DB_PATH"] = os.path.join(_TMP, "test.db")
os.environ["EXTRACTOR"] = "fixture"
os.environ["GEMINI_API_KEY"] = ""
os.environ["GOOGLE_API_KEY"] = ""
os.environ["ANTHROPIC_API_KEY"] = ""
os.environ["AS_OF_DATE"] = "2026-11-27"
os.environ["STAGE_DELAY_MS"] = "0"
os.environ["LLM_SUMMARY"] = "false"

import pytest  # noqa: E402
from sqlmodel import Session  # noqa: E402

from app.db import engine, init_db  # noqa: E402
from app.seed import reset  # noqa: E402

init_db()


@pytest.fixture()
def session():
    with Session(engine) as s:
        reset(s)
        yield s
