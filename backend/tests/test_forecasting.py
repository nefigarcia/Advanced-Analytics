"""Forecasting accuracy, intervals, growth scenarios and fallbacks."""

from __future__ import annotations

import numpy as np
import pytest

from app.forecasting.engine import forecast, month_label
from app.schemas.forecasting import ForecastRequest


def seasonal_series(n=48, level=1000, trend=5, amp=0.3, noise=0.03, seed=0):
    rng = np.random.default_rng(seed)
    t = np.arange(n)
    season = 1 + amp * np.sin(2 * np.pi * (t - 3) / 12)
    return list((level + trend * t) * season * (1 + rng.normal(0, noise, n)))


def req(series, **kw):
    return ForecastRequest(series=series, **kw)


def test_month_label():
    assert month_label("2024-11", 0) == "2024-11"
    assert month_label("2024-11", 2) == "2025-01"


def test_recovers_seasonal_pattern():
    full = seasonal_series(60)
    res = forecast(req([{"key": "a", "start": "2021-01", "values": full[:48]}], horizon_months=12))
    s = res.series[0]
    assert s.method in {"holt_winters", "holt_winters_damped", "seasonal_naive"}
    pred = np.array([p.forecast for p in s.points])
    actual = np.array(full[48:60])
    mape = np.mean(np.abs(pred - actual) / actual)
    assert mape < 0.10
    assert s.points[0].period == "2025-01"


def test_auto_selects_by_validation_and_reports_metrics():
    res = forecast(req([{"key": "a", "start": "2021-01", "values": seasonal_series(48)}]))
    s = res.series[0]
    methods = {v.method for v in s.validation}
    assert methods == {"seasonal_naive", "holt_winters", "holt_winters_damped"}
    scored = [v for v in s.validation if v.wape_pct is not None]
    assert s.method == min(scored, key=lambda v: v.wape_pct).method
    assert all(v.folds >= 1 for v in scored)


def test_intervals_contain_point_and_widen():
    res = forecast(req([{"key": "a", "start": "2021-01", "values": seasonal_series(48, noise=0.08)}],
                       horizon_months=12, interval_level=0.9))
    pts = res.series[0].points
    assert all(p.lower <= p.forecast <= p.upper for p in pts)
    assert (pts[-1].upper - pts[-1].lower) >= 0.8 * (pts[0].upper - pts[0].lower)


def test_growth_scenario_scales_forecast():
    data = [{"key": "a", "start": "2021-01", "values": seasonal_series(48)}]
    base = forecast(req(data, method="holt_winters"))
    up = forecast(req(data, method="holt_winters", annual_growth_pct=10))
    ratio = up.series[0].next_12_months_tons / base.series[0].next_12_months_tons
    expected = np.mean([(1.1) ** ((i + 1) / 12) for i in range(12)])
    assert ratio == pytest.approx(expected, rel=0.02)


def test_reproducible():
    data = [{"key": "a", "start": "2021-01", "values": seasonal_series(36)}]
    assert forecast(req(data)).model_dump(exclude={"meta"}) == forecast(req(data)).model_dump(exclude={"meta"})


def test_parallel_matches_serial(monkeypatch):
    data = [{"key": f"s{i}", "start": "2023-01", "values": seasonal_series(36, level=500 + 40 * i, seed=i)} for i in range(18)]
    monkeypatch.setenv("FORECAST_WORKERS", "1")
    serial = forecast(req(data, horizon_months=6)).model_dump(exclude={"meta"})
    monkeypatch.setenv("FORECAST_WORKERS", "3")
    parallel = forecast(req(data, horizon_months=6)).model_dump(exclude={"meta"})
    assert parallel == serial


def test_short_series_fallback():
    res = forecast(req([{"key": "short", "start": "2026-01", "values": [10, 12, 11, 13, 12]}], horizon_months=3))
    s = res.series[0]
    assert s.method == "naive_mean"
    assert s.warnings
    assert len(s.points) == 3


def test_aggregate_sums_series():
    data = [
        {"key": "a", "start": "2021-01", "values": seasonal_series(36, seed=1)},
        {"key": "b", "start": "2021-01", "values": seasonal_series(36, level=500, seed=2)},
    ]
    res = forecast(req(data, horizon_months=6))
    for i in range(6):
        total = sum(s.points[i].forecast for s in res.series)
        assert res.aggregate.points[i].forecast == pytest.approx(total, rel=1e-6)
    assert len(res.aggregate.seasonal_index) == 12
    assert np.mean(res.aggregate.seasonal_index) == pytest.approx(1, abs=1e-3)


def test_rejects_negative_values():
    with pytest.raises(ValueError):
        ForecastRequest(series=[{"key": "x", "start": "2024-01", "values": [1, -2, 3]}])
