"""Monthly demand forecasting.

Candidate methods (statistical, appropriate for ~2-5 years of monthly data):
  seasonal_naive        y[t+h] = y[t+h-12k]                         (baseline)
  holt_winters          additive trend, seasonal (mult. if strictly positive)
  holt_winters_damped   damped additive trend, seasonal

Selection ("auto"): rolling-origin, time-ordered validation — each fold trains
on data before the origin and scores the next `holdout_months`. The method
with the lowest pooled WAPE is refit on the full history.

Prediction intervals come from simulated future sample paths (model error
simulation for Holt-Winters; Gaussian seasonal-random-walk noise for the
naive baseline). Paths are summed across series to get aggregate intervals
(assumes independent series errors — stated in the response).
"""

from __future__ import annotations

import math
import multiprocessing as mp
import os
import time
import warnings as pywarnings
import zlib
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from itertools import repeat

import numpy as np
from statsmodels.tsa.holtwinters import ExponentialSmoothing

from app import __version__
from app.schemas.common import ComputeMeta
from app.schemas.forecasting import (
    AggregateForecast,
    ForecastPoint,
    ForecastRequest,
    ForecastResponse,
    MethodMetrics,
    SeriesForecast,
    SeriesIn,
)

SEASON = 12
CANDIDATES = ("seasonal_naive", "holt_winters", "holt_winters_damped")
MIN_TRAIN = {"seasonal_naive": SEASON, "holt_winters": 2 * SEASON, "holt_winters_damped": 2 * SEASON}


def month_label(start: str, offset: int) -> str:
    y, m = int(start[:4]), int(start[5:7])
    idx = y * 12 + (m - 1) + offset
    return f"{idx // 12:04d}-{idx % 12 + 1:02d}"


@dataclass
class Fit:
    method: str
    point: np.ndarray  # (h,)
    paths: np.ndarray  # (h, R)
    params: dict[str, float | None]


def _fit(method: str, y: np.ndarray, h: int, paths: int, rng: np.random.Generator, seed: int) -> Fit:
    n = len(y)
    if method == "seasonal_naive" or n < MIN_TRAIN.get(method, SEASON):
        if n >= SEASON:
            idx = np.array([n - SEASON + (i % SEASON) for i in range(h)])
            point = y[idx].astype(float)
            resid = y[SEASON:] - y[:-SEASON]
            k = np.array([i // SEASON + 1 for i in range(h)])
        else:  # too short for seasonality: naive mean of the last observations
            point = np.full(h, float(y[-min(n, 3):].mean()))
            resid = np.diff(y) if n > 1 else np.zeros(1)
            k = np.ones(h)
        sigma = float(np.std(resid, ddof=1)) if len(resid) > 1 else 0.0
        noise = rng.normal(0.0, 1.0, size=(h, paths)) * (sigma * np.sqrt(k))[:, None]
        used = "seasonal_naive" if n >= SEASON else "naive_mean"
        return Fit(used, point, np.maximum(point[:, None] + noise, 0.0), {"sigma": sigma})

    seasonal = "mul" if np.all(y > 0) else "add"
    damped = method == "holt_winters_damped"
    with pywarnings.catch_warnings():
        pywarnings.simplefilter("ignore")
        model = ExponentialSmoothing(
            y.astype(float), trend="add", damped_trend=damped, seasonal=seasonal,
            seasonal_periods=SEASON, initialization_method="estimated",
        )
        res = model.fit(optimized=True)
        point = np.asarray(res.forecast(h), dtype=float)
        sims = np.asarray(
            res.simulate(h, anchor="end", repetitions=paths, error="add", random_state=seed), dtype=float
        ).reshape(h, paths)
    if not np.all(np.isfinite(point)):
        raise FloatingPointError("non-finite forecast")
    p = res.params
    params = {
        "alpha": _f(p.get("smoothing_level")),
        "beta": _f(p.get("smoothing_trend")),
        "gamma": _f(p.get("smoothing_seasonal")),
        "phi": _f(p.get("damping_trend")) if damped else None,
        "seasonality": 1.0 if seasonal == "mul" else 0.0,
    }
    return Fit(method, np.maximum(point, 0.0), np.maximum(sims, 0.0), params)


def _f(v) -> float | None:
    try:
        v = float(v)
        return v if math.isfinite(v) else None
    except (TypeError, ValueError):
        return None


def _validate(method: str, y: np.ndarray, req: ForecastRequest, rng, seed) -> tuple[MethodMetrics, list[tuple]]:
    errors: list[tuple[float, float]] = []  # (actual, forecast)
    folds = 0
    n = len(y)
    for f in range(req.validation_folds):
        origin = n - req.holdout_months - 3 * (req.validation_folds - 1 - f)
        if origin < MIN_TRAIN[method]:
            continue
        steps = min(req.holdout_months, n - origin)
        try:
            fit = _fit(method, y[:origin], steps, 50, rng, seed)
        except Exception:  # noqa: BLE001 — failed fits are skipped and reported via fold count
            continue
        folds += 1
        errors += list(zip(y[origin:origin + steps], fit.point))
    return _metrics(method, errors, folds), errors


def _metrics(method: str, errors: list[tuple[float, float]], folds: int) -> MethodMetrics:
    if not errors:
        return MethodMetrics(method=method, mape_pct=None, wape_pct=None, rmse=None, bias_pct=None, folds=0)
    a = np.array([e[0] for e in errors])
    f = np.array([e[1] for e in errors])
    denom = np.abs(a).sum()
    pos = a > 0
    return MethodMetrics(
        method=method,
        mape_pct=round(float(np.mean(np.abs(f[pos] - a[pos]) / a[pos]) * 100), 3) if pos.any() else None,
        wape_pct=round(float(np.abs(f - a).sum() / denom * 100), 3) if denom else None,
        rmse=round(float(np.sqrt(np.mean((f - a) ** 2))), 4),
        bias_pct=round(float((f - a).sum() / denom * 100), 3) if denom else None,
        folds=folds,
    )


def _seasonal_index(total: np.ndarray, start: str) -> list[float]:
    """Ratio-to-centred-moving-average seasonal indices (Jan..Dec), normalised to mean 1."""
    n = len(total)
    if n < 2 * SEASON:
        return [1.0] * 12
    kernel = np.r_[0.5, np.ones(11), 0.5] / 12
    cma = np.convolve(total, kernel, mode="valid")  # aligned to index 6..n-7
    ratios: dict[int, list[float]] = {m: [] for m in range(12)}
    start_m = int(start[5:7]) - 1
    for i, c in enumerate(cma):
        t = i + 6
        if c > 0:
            ratios[(start_m + t) % 12].append(total[t] / c)
    idx = np.array([np.mean(ratios[m]) if ratios[m] else 1.0 for m in range(12)])
    idx = idx / idx.mean()
    return [round(float(v), 4) for v in idx]


def _worker_count(n_series: int) -> int:
    """Parallelism for independent series fits; FORECAST_WORKERS overrides (1 = serial)."""
    configured = int(os.getenv("FORECAST_WORKERS", "0")) or min(os.cpu_count() or 1, 4)
    return 1 if n_series < 16 else max(1, min(configured, n_series))


def _forecast_one(s: SeriesIn, req: ForecastRequest):
    """Validate, select, fit and simulate one series. Module-level so it can run in a worker process.

    Returns (SeriesForecast, point, paths, validation errors by method, folds by method).
    """
    h = req.horizon_months
    lo_q, hi_q = (1 - req.interval_level) / 2, 1 - (1 - req.interval_level) / 2
    growth = np.array([(1 + req.annual_growth_pct / 100) ** ((i + 1) / 12) for i in range(h)])
    y = np.asarray(s.values, dtype=float)
    warns: list[str] = []
    seed = req.seed + zlib.crc32(s.key.encode()) % 100_000  # stable across processes
    series_rng = np.random.default_rng(seed)

    candidates = CANDIDATES if req.method == "auto" else (req.method,)
    validation: list[MethodMetrics] = []
    errs_by_method: dict[str, list[tuple]] = {}
    folds_by_method: dict[str, int] = {}
    for mth in candidates:
        mm, errs = _validate(mth, y, req, series_rng, seed)
        validation.append(mm)
        errs_by_method[mth] = errs
        folds_by_method[mth] = mm.folds

    if req.method == "auto":
        scored = [v for v in validation if v.wape_pct is not None]
        if scored:
            best = min(scored, key=lambda v: (v.wape_pct, CANDIDATES.index(v.method)))
            chosen, reason = best.method, f"lowest validation WAPE ({best.wape_pct:.1f}%)"
        else:
            chosen, reason = "seasonal_naive", "insufficient history for validation; baseline used"
            warns.append("Insufficient history for time-based validation.")
    else:
        chosen, reason = req.method, "method fixed by request"

    try:
        fit = _fit(chosen, y, h, req.simulation_paths, series_rng, seed)
    except Exception as exc:  # noqa: BLE001
        warns.append(f"{chosen} failed ({exc.__class__.__name__}); fell back to seasonal_naive.")
        fit = _fit("seasonal_naive", y, h, req.simulation_paths, series_rng, seed)
    if fit.method != chosen:
        warns.append(f"History too short for {chosen}; used {fit.method}.")

    point = fit.point * growth
    paths = fit.paths * growth[:, None]
    lower = np.quantile(paths, lo_q, axis=1)
    upper = np.quantile(paths, hi_q, axis=1)
    n = len(y)
    points = [
        ForecastPoint(
            period=month_label(s.start, n + i),
            forecast=round(float(point[i]), 3),
            lower=round(float(min(lower[i], point[i])), 3),
            upper=round(float(max(upper[i], point[i])), 3),
        )
        for i in range(h)
    ]
    next12 = float(point[:12].sum()) if h >= 12 else float(point.sum() * 12 / h)
    if h < 12:
        warns.append("next_12_months_tons annualised from a horizon shorter than 12 months.")
    sf = SeriesForecast(
        key=s.key, customer_code=s.customer_code, sku=s.sku, method=fit.method, selection_reason=reason,
        validation=validation, parameters=fit.params, points=points,
        next_12_months_tons=round(next12, 3), history_last_12_months_tons=round(float(y[-12:].sum()), 3),
        warnings=warns,
    )
    return sf, point, paths, errs_by_method, folds_by_method


def forecast(req: ForecastRequest) -> ForecastResponse:
    t0 = time.perf_counter()
    h = req.horizon_months
    lo_q, hi_q = (1 - req.interval_level) / 2, 1 - (1 - req.interval_level) / 2
    global_warnings: list[str] = []
    out: list[SeriesForecast] = []
    agg_paths = np.zeros((h, req.simulation_paths))
    agg_point = np.zeros(h)
    pooled: dict[str, list[tuple]] = {m: [] for m in CANDIDATES}
    pooled_folds: dict[str, int] = {m: 0 for m in CANDIDATES}
    method_counts: dict[str, int] = {}

    # Align all series on a common calendar for aggregation.
    first = min(s.start for s in req.series)
    common_start = first

    def offset_of(s: SeriesIn) -> int:
        return (int(s.start[:4]) * 12 + int(s.start[5:7])) - (int(common_start[:4]) * 12 + int(common_start[5:7]))

    end_offsets = {offset_of(s) + len(s.values) for s in req.series}
    if len(end_offsets) > 1:
        global_warnings.append("Series end in different months; aggregate forecast aligns by forecast step.")
    total_len = max(end_offsets)
    total_hist = np.zeros(total_len)

    for s in req.series:
        y = np.asarray(s.values, dtype=float)
        total_hist[offset_of(s): offset_of(s) + len(y)] += y

    workers = _worker_count(len(req.series))
    if workers > 1:
        # forkserver: safe alongside uvicorn's threads; map() preserves order → deterministic aggregation
        ctx = mp.get_context("forkserver" if "forkserver" in mp.get_all_start_methods() else "spawn")
        with ProcessPoolExecutor(max_workers=workers, mp_context=ctx) as pool:
            results = list(pool.map(_forecast_one, req.series, repeat(req), chunksize=max(1, len(req.series) // (workers * 4))))
    else:
        results = [_forecast_one(s, req) for s in req.series]

    for sf, point, paths, errs, folds in results:
        out.append(sf)
        agg_point += point
        agg_paths += paths
        for mth, e in errs.items():
            pooled[mth] += e
            pooled_folds[mth] += folds[mth]
        method_counts[sf.method] = method_counts.get(sf.method, 0) + 1

    agg_lower = np.quantile(agg_paths, lo_q, axis=1)
    agg_upper = np.quantile(agg_paths, hi_q, axis=1)
    agg_points = [
        ForecastPoint(
            period=month_label(common_start, total_len + i), forecast=round(float(agg_point[i]), 3),
            lower=round(float(min(agg_lower[i], agg_point[i])), 3),
            upper=round(float(max(agg_upper[i], agg_point[i])), 3),
        )
        for i in range(h)
    ]
    validation_summary = [_metrics(m, pooled[m], pooled_folds[m]) for m in CANDIDATES if pooled_folds[m] or req.method == m]
    if req.annual_growth_pct:
        global_warnings.append(
            f"A {req.annual_growth_pct:+.1f}%/yr growth scenario is applied on top of the statistical baseline."
        )

    return ForecastResponse(
        request_id=req.request_id, horizon_months=h, interval_level=req.interval_level,
        annual_growth_pct=req.annual_growth_pct, series=out,
        aggregate=AggregateForecast(
            points=agg_points, seasonal_index=_seasonal_index(total_hist, common_start),
            interval_note="Aggregate interval from summed simulated paths; assumes independent series errors.",
        ),
        method_summary=method_counts, validation_summary=validation_summary, warnings=global_warnings,
        meta=ComputeMeta(
            compute_version=__version__, runtime_ms=int((time.perf_counter() - t0) * 1000),
            units={"quantity": "short tons per month", "period": "calendar month YYYY-MM"},
        ),
    )
