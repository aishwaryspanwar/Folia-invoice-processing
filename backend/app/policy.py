"""Typed view over policy.yaml. Numbers become Decimal at load time."""
from __future__ import annotations

from decimal import Decimal
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml
from pydantic import BaseModel, field_validator

from .config import settings


def _dec(v: Any) -> Decimal:
    return Decimal(str(v))


class Company(BaseModel):
    name: str
    city: str = ""
    state_code: str
    gstin: str
    currency: str = "INR"


class Tolerance(BaseModel):
    price_pct: Decimal
    price_abs: Decimal
    qty_pct: Decimal
    total_pct: Decimal

    @field_validator("*", mode="before")
    @classmethod
    def _to_dec(cls, v: Any) -> Decimal:
        return _dec(v)


class Duplicates(BaseModel):
    fuzzy_block_score: Decimal
    fuzzy_hold_score: Decimal
    date_window_days: int

    @field_validator("fuzzy_block_score", "fuzzy_hold_score", mode="before")
    @classmethod
    def _d(cls, v: Any) -> Decimal:
        return _dec(v)


class POMatch(BaseModel):
    min_candidate_score: Decimal
    ambiguity_margin: Decimal

    @field_validator("*", mode="before")
    @classmethod
    def _to_dec(cls, v: Any) -> Decimal:
        return _dec(v)


class Dates(BaseModel):
    max_age_days: int
    allow_future_days: int


class Demo(BaseModel):
    stage_delay_ms: int = 350


class Policy(BaseModel):
    company: Company
    tolerance: Tolerance
    arithmetic_tolerance_abs: Decimal
    duplicates: Duplicates
    po_match: POMatch
    dates: Dates
    demo: Demo = Demo()

    @field_validator("arithmetic_tolerance_abs", mode="before")
    @classmethod
    def _d(cls, v: Any) -> Decimal:
        return _dec(v)


def load_policy(path: Path | None = None) -> Policy:
    raw = yaml.safe_load((path or settings.policy_path).read_text(encoding="utf-8"))
    return Policy.model_validate(raw)


@lru_cache(maxsize=1)
def get_policy() -> Policy:
    return load_policy()


def raw_policy_text() -> str:
    return settings.policy_path.read_text(encoding="utf-8")
