"""User-facing copy rules: no em dashes anywhere a person can read them, and short reasons stay short."""
from pathlib import Path

from sqlmodel import Session, select

from app.api.demo_catalog import manifest
from app.config import settings
from app.db import engine
from app.models import RuleResultRow, Run
from app.pipeline.decide import BUSY_ACTION, NEXT_ACTIONS
from app.pipeline.explain import LEAD
from app.pipeline.rules import CATALOGUE
from app.pipeline.runner import run_pipeline
from app.pipeline.short import DECISION_SHORT, SHORT_BY_TITLE, short_for, short_reason

EM_DASH = "—"
ROOT = Path(__file__).resolve().parents[2]
SOURCE_DIRS = [ROOT / "backend" / "app", ROOT / "frontend" / "src"]
SOURCE_FILES = [ROOT / "frontend" / "index.html"]
SUFFIXES = {".py", ".ts", ".tsx", ".yaml", ".yml", ".html", ".css", ".json"}


def test_no_em_dash_in_source():
    # every string the app can show is written in one of these files (f-strings included)
    files = [p for d in SOURCE_DIRS for p in d.rglob("*") if p.suffix in SUFFIXES and "__pycache__" not in p.parts]
    files += [p for p in SOURCE_FILES if p.exists()]
    assert files
    offenders = [f"{p.relative_to(ROOT)}:{n}" for p in files
                 for n, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1) if EM_DASH in line]
    assert not offenders, "Em dash in user-facing source: " + ", ".join(offenders)


def test_no_em_dash_in_fixed_strings():
    strings = [*NEXT_ACTIONS.values(), BUSY_ACTION, *LEAD.values(), *SHORT_BY_TITLE.values(), *DECISION_SHORT.values()]
    strings += [text for row in CATALOGUE for text in row if isinstance(text, str)]
    assert not [s for s in strings if EM_DASH in s]


def test_short_reasons_are_short():
    for text in [*SHORT_BY_TITLE.values(), *DECISION_SHORT.values()]:
        assert len(text.split()) <= 12, text


def test_generated_reasons_have_no_em_dash(session):
    """Run every demo scenario and check what the pipeline actually wrote: summaries, next steps, rule messages."""
    for sc in manifest():
        with Session(engine) as s:
            run = Run(file_name=sc["file"], file_path=str(settings.demo_dir / sc["file"]), source="suite",
                      scenario_id=sc["id"])
            s.add(run)
            s.commit()
            s.refresh(run)
            rid = run.id
        run_pipeline(rid, 0)
        with Session(engine) as s:
            run = s.get(Run, rid)
            rules = s.exec(select(RuleResultRow).where(RuleResultRow.run_id == rid)).all()
            texts = [run.summary or "", run.next_action or "", short_reason(run.decision, rules) or ""]
            texts += [t for r in rules for t in (r.title, r.message, short_for(r))]
        bad = [t for t in texts if EM_DASH in t]
        assert not bad, f"{sc['id']}: {bad}"
        assert len((short_reason(run.decision, rules) or "").split()) <= 12
