"""Replication runner: independent seeds, t-based confidence intervals, bottleneck detection."""

from __future__ import annotations

import math
import time

import numpy as np
from scipy import stats

from app import __version__
from app.schemas.common import ComputeMeta
from app.schemas.simulation import (
    MetricSummary,
    ReplicationResult,
    SimulationRequest,
    SimulationResponse,
    TimeSeriesPoint,
)
from app.simulation.warehouse import METRIC_UNITS, WarehouseModel

# Seeds are spaced by a large odd constant so replications use unrelated streams.
SEED_STRIDE = 7919


def replication_seed(base_seed: int, replication: int) -> int:
    return (base_seed + replication * SEED_STRIDE) % (2**31 - 1)


def summarize(values: list[float | None], confidence: float) -> MetricSummary:
    xs = np.array([v for v in values if v is not None and not math.isnan(v)], dtype=float)
    n = len(xs)
    if n == 0:
        return MetricSummary(mean=None, std=None, ci_low=None, ci_high=None, min=None, max=None, n=0)
    mean = float(xs.mean())
    if n == 1:
        return MetricSummary(mean=mean, std=None, ci_low=None, ci_high=None, min=mean, max=mean, n=1)
    std = float(xs.std(ddof=1))
    half = float(stats.t.ppf((1 + confidence) / 2, df=n - 1) * std / math.sqrt(n))
    return MetricSummary(
        mean=mean, std=std, ci_low=mean - half, ci_high=mean + half, min=float(xs.min()), max=float(xs.max()), n=n
    )


def run_simulation(req: SimulationRequest) -> SimulationResponse:
    t0 = time.perf_counter()
    warnings: list[str] = []
    reps: list[ReplicationResult] = []
    series: list[dict] = []
    for r in range(req.replications):
        seed = replication_seed(req.base_seed, r)
        model = WarehouseModel(req.parameters, seed, record_series=req.include_time_series and r == 0)
        metrics = model.run()
        if r == 0:
            series = model.series
        reps.append(ReplicationResult(replication=r, seed=seed, metrics=metrics, events_processed=model.stats.events))

    summary = {k: summarize([rep.metrics.get(k) for rep in reps], req.confidence_level) for k in METRIC_UNITS}

    util = {
        "Dock doors": summary["dock_utilization_pct"].mean or 0,
        "Forklifts": summary["forklift_utilization_pct"].mean or 0,
        "Pickers": summary["picker_utilization_pct"].mean or 0,
    }
    bottleneck = max(util, key=util.get) if any(util.values()) else None  # type: ignore[arg-type]
    for name, u in util.items():
        if u > 85:
            warnings.append(f"{name} utilisation averages {u:.1f}% — queues are likely to grow non-linearly.")
    backlog = summary["orders_open_at_end"].mean or 0
    received = summary["orders_received"].mean or 0
    if received and backlog > 0.1 * received:
        warnings.append("Open orders at horizon exceed 10% of orders received — the system may be unstable.")
    if req.replications < 5:
        warnings.append("Fewer than 5 replications: confidence intervals are wide.")

    p = req.parameters
    return SimulationResponse(
        request_id=req.request_id,
        replications=reps,
        summary=summary,
        metric_units=METRIC_UNITS,
        bottleneck=bottleneck,
        time_series=[TimeSeriesPoint(**pt) for pt in series if pt["hour"] >= p.warmup_days * 24],
        confidence_level=req.confidence_level,
        warnings=warnings,
        meta=ComputeMeta(
            compute_version=__version__,
            runtime_ms=int((time.perf_counter() - t0) * 1000),
            units={"time": "minutes internally; reported per metric_units", "quantity": "pallets / orders / trucks"},
        ),
    )
