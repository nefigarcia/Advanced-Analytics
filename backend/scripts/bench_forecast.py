"""Forecast engine benchmark: `python -m scripts.bench_forecast [n_series]` (run from backend/ or in the container).

Times serial vs parallel fits on synthetic seasonal series and reports where per-series time goes.
"""

from __future__ import annotations

import os
import sys
import time

import numpy as np


def make_series(n: int) -> list[dict]:
    rng = np.random.default_rng(0)
    t = np.arange(36)
    return [
        {"key": f"k{i}", "start": "2023-12",
         "values": list((500 + 50 * rng.random()) * (1 + 0.3 * np.sin(2 * np.pi * (t - 3) / 12)) * (1 + rng.normal(0, 0.04, 36)))}
        for i in range(n)
    ]


def main() -> None:
    from app.forecasting import engine
    from app.schemas.forecasting import ForecastRequest

    n = int(sys.argv[1]) if len(sys.argv) > 1 else 185
    req = ForecastRequest(series=make_series(n))
    print(f"cpu_count={os.cpu_count()} sched_affinity={len(os.sched_getaffinity(0)) if hasattr(os, 'sched_getaffinity') else 'n/a'}")

    s = req.series[0]
    y = np.asarray(s.values)
    rng = np.random.default_rng(1)
    for label, fn in [
        ("validate holt_winters", lambda: engine._validate("holt_winters", y, req, rng, 1)),
        ("fit+simulate holt_winters", lambda: engine._fit("holt_winters", y, 12, req.simulation_paths, rng, 1)),
        ("one series end-to-end", lambda: engine._forecast_one(s, req)),
    ]:
        t = time.perf_counter()
        fn()
        print(f"  {label}: {1000 * (time.perf_counter() - t):.0f} ms")

    for workers in ("1", "4"):
        os.environ["FORECAST_WORKERS"] = workers
        t = time.perf_counter()
        engine.forecast(req)
        print(f"workers={workers}: {time.perf_counter() - t:.1f}s for {n} series")


if __name__ == "__main__":
    main()
