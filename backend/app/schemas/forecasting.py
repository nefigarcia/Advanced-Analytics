"""Contracts for POST /compute/forecast (monthly demand forecasting)."""

from __future__ import annotations

import re
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.schemas.common import Code, ComputeMeta, StrictModel

ForecastMethod = Literal["auto", "seasonal_naive", "holt_winters", "holt_winters_damped"]
MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


class SeriesIn(StrictModel):
    key: str = Field(min_length=1, max_length=200)
    customer_code: Code | None = None
    sku: Code | None = None
    start: str = Field(description="First month of history, YYYY-MM")
    values: list[float] = Field(min_length=3, max_length=600, description="Monthly demand, tons")

    @field_validator("start")
    @classmethod
    def _month(cls, v: str) -> str:
        if not MONTH_RE.match(v):
            raise ValueError("start must be YYYY-MM")
        return v

    @field_validator("values")
    @classmethod
    def _non_negative(cls, v: list[float]) -> list[float]:
        if any(x < 0 for x in v):
            raise ValueError("demand values must be non-negative")
        return v


class ForecastRequest(StrictModel):
    request_id: str | None = None
    series: list[SeriesIn] = Field(min_length=1, max_length=2000)
    horizon_months: int = Field(default=12, ge=1, le=36)
    method: ForecastMethod = "auto"
    holdout_months: int = Field(default=6, ge=1, le=24, description="Months per validation fold")
    validation_folds: int = Field(default=2, ge=1, le=6, description="Rolling-origin folds, 3 months apart")
    annual_growth_pct: float = Field(default=0, ge=-90, le=500, description="Scenario uplift on the baseline")
    interval_level: float = Field(default=0.8, gt=0.5, lt=1)
    simulation_paths: int = Field(default=400, ge=50, le=5000)
    seed: int = Field(default=7, ge=0)

    @model_validator(mode="after")
    def _unique_keys(self) -> "ForecastRequest":
        if len({s.key for s in self.series}) != len(self.series):
            raise ValueError("series keys must be unique")
        return self


class ForecastPoint(StrictModel):
    period: str
    forecast: float
    lower: float
    upper: float


class MethodMetrics(StrictModel):
    method: str
    mape_pct: float | None
    wape_pct: float | None
    rmse: float | None
    bias_pct: float | None
    folds: int


class SeriesForecast(StrictModel):
    key: str
    customer_code: Code | None
    sku: Code | None
    method: str
    selection_reason: str
    validation: list[MethodMetrics]
    parameters: dict[str, float | None]
    points: list[ForecastPoint]
    next_12_months_tons: float
    history_last_12_months_tons: float
    warnings: list[str]


class AggregateForecast(StrictModel):
    points: list[ForecastPoint]
    seasonal_index: list[float] = Field(description="12 multiplicative indices, Jan..Dec, from total history")
    interval_note: str


class ForecastResponse(StrictModel):
    request_id: str | None
    horizon_months: int
    interval_level: float
    annual_growth_pct: float
    series: list[SeriesForecast]
    aggregate: AggregateForecast
    method_summary: dict[str, int]
    validation_summary: list[MethodMetrics]
    warnings: list[str]
    meta: ComputeMeta
