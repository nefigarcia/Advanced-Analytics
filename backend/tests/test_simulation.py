"""Simulation reproducibility and behavioural validation."""

from __future__ import annotations

import pytest

from app.schemas.simulation import SimulationParameters, SimulationRequest
from app.simulation.runner import run_simulation
from app.simulation.warehouse import WarehouseModel

FAST = dict(horizon_days=6, warmup_days=1)


def test_same_seed_is_bit_identical():
    p = SimulationParameters(**FAST)
    a = WarehouseModel(p, seed=99).run()
    b = WarehouseModel(p, seed=99).run()
    assert a == b


def test_different_seeds_differ():
    p = SimulationParameters(**FAST)
    assert WarehouseModel(p, seed=1).run() != WarehouseModel(p, seed=2).run()


def test_replication_run_is_reproducible_and_ci_brackets_mean():
    req = SimulationRequest(parameters=SimulationParameters(**FAST), replications=6, base_seed=5)
    r1, r2 = run_simulation(req), run_simulation(req)
    assert [x.metrics for x in r1.replications] == [x.metrics for x in r2.replications]
    assert len({x.seed for x in r1.replications}) == 6
    s = r1.summary["avg_truck_turnaround_minutes"]
    assert s.n == 6 and s.ci_low <= s.mean <= s.ci_high


def test_more_docks_reduce_waiting():
    heavy = dict(FAST, inbound_trucks_per_day=60, orders_per_day=40, forklifts=20, enable_breakdowns=False)
    few = run_simulation(SimulationRequest(parameters=SimulationParameters(**heavy, dock_doors=4), replications=4))
    many = run_simulation(SimulationRequest(parameters=SimulationParameters(**heavy, dock_doors=16), replications=4))
    assert many.summary["avg_dock_wait_minutes"].mean < few.summary["avg_dock_wait_minutes"].mean


def test_breakdowns_reduce_availability():
    off = run_simulation(SimulationRequest(parameters=SimulationParameters(**FAST, enable_breakdowns=False),
                                           replications=3))
    on = run_simulation(SimulationRequest(parameters=SimulationParameters(**FAST, forklift_mtbf_hours=10,
                                                                          forklift_mttr_hours=4), replications=3))
    assert off.summary["forklift_availability_pct"].mean == pytest.approx(100)
    assert off.summary["forklift_breakdowns"].mean == 0
    assert on.summary["forklift_breakdowns"].mean > 0
    assert on.summary["forklift_availability_pct"].mean < 100


def test_throughput_matches_arrival_rate():
    p = SimulationParameters(horizon_days=30, warmup_days=2, inbound_trucks_per_day=20,
                             pallets_per_inbound_truck=20, enable_breakdowns=False)
    res = run_simulation(SimulationRequest(parameters=p, replications=5))
    assert res.summary["pallets_received_per_day"].mean == pytest.approx(400, rel=0.15)
    assert res.summary["inbound_trucks_arrived"].mean == pytest.approx(20 * 28, rel=0.15)


def test_utilisation_bounds_and_time_series():
    res = run_simulation(SimulationRequest(parameters=SimulationParameters(**FAST), replications=2))
    for k in ("dock_utilization_pct", "forklift_utilization_pct", "picker_utilization_pct"):
        assert 0 <= res.summary[k].mean <= 100
    assert res.time_series and res.time_series[0].hour >= 24
    assert res.bottleneck in {"Dock doors", "Forklifts", "Pickers"}


def test_invalid_warmup_rejected():
    with pytest.raises(ValueError):
        SimulationParameters(horizon_days=2, warmup_days=3)
