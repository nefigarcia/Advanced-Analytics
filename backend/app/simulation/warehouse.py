"""SimPy discrete-event model of a distribution warehouse.

Entities and flows (time unit = minutes):

  Inbound truck  : arrive -> queue for dock door -> setup -> unload with a
                   forklift (pallets x min/pallet) -> release -> depart
  Outbound order : arrive -> queue for picker -> pick (lines x min/line) ->
                   staged -> queue for dock + forklift -> load -> dispatch
  Forklift fault : each forklift fails after Exp(MTBF) operating-calendar time,
                   is seized at top priority when its current task finishes
                   (non-preemptive) and is repaired for Exp(MTTR).

Arrivals are Poisson within the daily operating window; processing may run
past the window (overtime). Observations start after the warm-up period.
"""

from __future__ import annotations

import math
import random
from dataclasses import dataclass, field

import numpy as np
import simpy

from app.schemas.simulation import SimulationParameters

MIN_PER_DAY = 1440.0

METRIC_UNITS: dict[str, str] = {
    "inbound_trucks_arrived": "trucks",
    "inbound_trucks_completed": "trucks",
    "avg_dock_wait_minutes": "minutes",
    "p95_dock_wait_minutes": "minutes",
    "max_dock_wait_minutes": "minutes",
    "avg_truck_turnaround_minutes": "minutes",
    "truck_turnaround_within_target_pct": "%",
    "orders_received": "orders",
    "orders_dispatched": "orders",
    "orders_open_at_end": "orders",
    "avg_order_cycle_hours": "hours",
    "p95_order_cycle_hours": "hours",
    "order_sla_attainment_pct": "%",
    "avg_pick_wait_minutes": "minutes",
    "avg_load_wait_minutes": "minutes",
    "dock_utilization_pct": "%",
    "forklift_utilization_pct": "%",
    "forklift_availability_pct": "%",
    "picker_utilization_pct": "%",
    "forklift_breakdowns": "events",
    "forklift_downtime_hours": "hours",
    "avg_dock_queue_length": "trucks/orders",
    "max_dock_queue_length": "trucks/orders",
    "avg_pick_queue_length": "orders",
    "max_pick_queue_length": "orders",
    "pallets_received_per_day": "pallets/day",
    "pallets_shipped_per_day": "pallets/day",
}


class TimeWeighted:
    """Time-weighted average of a piecewise-constant state, counted after warm-up."""

    def __init__(self, env: simpy.Environment, warmup: float):
        self.env, self.warmup = env, warmup
        self.value = 0
        self.last = 0.0
        self.area = 0.0
        self.max = 0

    def set(self, value: int) -> None:
        now = self.env.now
        start = max(self.last, self.warmup)
        if now > start:
            self.area += self.value * (now - start)
        self.last = now
        self.value = value
        if now >= self.warmup:
            self.max = max(self.max, value)

    def mean(self, end: float) -> float:
        self.set(self.value)
        span = end - self.warmup
        return self.area / span if span > 0 else 0.0


@dataclass
class _Stats:
    dock_waits: list[float] = field(default_factory=list)
    turnarounds: list[float] = field(default_factory=list)
    pick_waits: list[float] = field(default_factory=list)
    load_waits: list[float] = field(default_factory=list)
    cycle_times: list[float] = field(default_factory=list)
    trucks_arrived: int = 0
    orders_received: int = 0
    pallets_received: float = 0
    pallets_shipped: float = 0
    breakdowns: int = 0
    downtime: float = 0.0
    events: int = 0


class WarehouseModel:
    def __init__(self, p: SimulationParameters, seed: int, record_series: bool = False):
        self.p = p
        self.rng = random.Random(seed)
        self.env = simpy.Environment()
        self.horizon = p.horizon_days * MIN_PER_DAY
        self.warmup = p.warmup_days * MIN_PER_DAY
        self.docks = simpy.Resource(self.env, capacity=p.dock_doors)
        self.forklifts = simpy.PriorityResource(self.env, capacity=p.forklifts)
        self.pickers = simpy.Resource(self.env, capacity=p.pickers)
        tw = lambda: TimeWeighted(self.env, self.warmup)  # noqa: E731
        self.t_docks, self.t_dockq, self.t_fl_work, self.t_fl_down = tw(), tw(), tw(), tw()
        self.t_pickers, self.t_pickq = tw(), tw()
        self.fl_working = 0
        self.fl_down = 0
        self.orders_in_system = 0
        self.stats = _Stats()
        self.record_series = record_series
        self.series: list[dict] = []

    # ---- random variates ---------------------------------------------------------
    def _task(self, mean: float) -> float:
        """Gamma-distributed task time with the configured coefficient of variation."""
        cv = self.p.processing_time_cv
        if cv <= 0 or mean <= 0:
            return mean
        shape = 1 / cv**2
        return self.rng.gammavariate(shape, mean / shape)

    def _count(self, mean: float) -> int:
        """Positive integer count around a mean (Poisson, at least 1)."""
        return max(1, _poisson(self.rng, mean))

    def _next_arrival(self, rate_per_day: float):
        """Poisson arrivals restricted to the daily operating window."""
        window = self.p.operating_hours_per_day * 60
        rate = rate_per_day / window  # per operating minute
        op_clock = 0.0
        while True:
            op_clock += self.rng.expovariate(rate)
            day, offset = divmod(op_clock, window)
            yield day * MIN_PER_DAY + offset

    # ---- state bookkeeping -------------------------------------------------------
    def _update(self) -> None:
        self.t_docks.set(self.docks.count)
        self.t_dockq.set(len(self.docks.queue))
        self.t_fl_work.set(self.fl_working)
        self.t_fl_down.set(self.fl_down)
        self.t_pickers.set(self.pickers.count)
        self.t_pickq.set(len(self.pickers.queue))
        self.stats.events += 1

    def _observed(self, t: float) -> bool:
        return t >= self.warmup

    # ---- processes ---------------------------------------------------------------
    def truck_source(self):
        if self.p.inbound_trucks_per_day <= 0:
            return
        for t in self._next_arrival(self.p.inbound_trucks_per_day):
            if t >= self.horizon:
                return
            yield self.env.timeout(t - self.env.now)
            self.env.process(self.inbound_truck())

    def inbound_truck(self):
        arrive = self.env.now
        if self._observed(arrive):
            self.stats.trucks_arrived += 1
        pallets = self._count(self.p.pallets_per_inbound_truck)
        with self.docks.request() as dock:
            self._update()
            yield dock
            got_dock = self.env.now
            self._update()
            yield self.env.timeout(self._task(self.p.dock_setup_minutes))
            with self.forklifts.request(priority=1) as fl:
                yield fl
                self.fl_working += 1
                self._update()
                yield self.env.timeout(self._task(pallets * self.p.unload_minutes_per_pallet))
                self.fl_working -= 1
        self._update()
        if self._observed(arrive):
            self.stats.dock_waits.append(got_dock - arrive)
            self.stats.turnarounds.append(self.env.now - arrive)
            self.stats.pallets_received += pallets

    def order_source(self):
        if self.p.orders_per_day <= 0:
            return
        for t in self._next_arrival(self.p.orders_per_day):
            if t >= self.horizon:
                return
            yield self.env.timeout(t - self.env.now)
            self.env.process(self.order())

    def order(self):
        arrive = self.env.now
        observed = self._observed(arrive)
        if observed:
            self.stats.orders_received += 1
        self.orders_in_system += 1
        lines = self._count(self.p.lines_per_order_mean)
        pallets = self._count(self.p.pallets_per_order_mean)
        with self.pickers.request() as picker:
            self._update()
            yield picker
            pick_start = self.env.now
            self._update()
            yield self.env.timeout(self._task(lines * self.p.pick_minutes_per_line))
        self._update()
        staged = self.env.now
        with self.docks.request() as dock:
            self._update()
            yield dock
            self._update()
            with self.forklifts.request(priority=1) as fl:
                yield fl
                load_start = self.env.now
                self.fl_working += 1
                self._update()
                yield self.env.timeout(self._task(pallets * self.p.load_minutes_per_pallet))
                self.fl_working -= 1
        self.orders_in_system -= 1
        self._update()
        if observed:
            self.stats.pick_waits.append(pick_start - arrive)
            self.stats.load_waits.append(load_start - staged)
            self.stats.cycle_times.append(self.env.now - arrive)
            self.stats.pallets_shipped += pallets

    def forklift_failures(self, idx: int):
        mtbf = self.p.forklift_mtbf_hours * 60
        mttr = self.p.forklift_mttr_hours * 60
        while True:
            yield self.env.timeout(self.rng.expovariate(1 / mtbf))
            with self.forklifts.request(priority=0) as fl:  # seize ahead of queued work
                yield fl
                self.fl_down += 1
                self._update()
                start = self.env.now
                yield self.env.timeout(self.rng.expovariate(1 / mttr))
                self.fl_down -= 1
                self._update()
                if self._observed(start):
                    self.stats.breakdowns += 1
                self.stats.downtime += max(0.0, self.env.now - max(start, self.warmup))

    def sampler(self):
        while True:
            self.series.append({
                "hour": round(self.env.now / 60, 2),
                "dock_queue": len(self.docks.queue),
                "docks_in_use": self.docks.count,
                "forklifts_working": self.fl_working,
                "forklifts_down": self.fl_down,
                "pick_queue": len(self.pickers.queue),
                "orders_in_system": self.orders_in_system,
            })
            yield self.env.timeout(60)

    # ---- run ---------------------------------------------------------------------
    def run(self) -> dict[str, float | None]:
        p = self.p
        self.env.process(self.truck_source())
        self.env.process(self.order_source())
        if p.enable_breakdowns:
            for i in range(p.forklifts):
                self.env.process(self.forklift_failures(i))
        if self.record_series:
            self.env.process(self.sampler())
        self.env.run(until=self.horizon)
        end = self.horizon
        observed_min = end - self.warmup
        observed_days = observed_min / MIN_PER_DAY
        st = self.stats

        fl_work = self.t_fl_work.mean(end)
        fl_down = self.t_fl_down.mean(end)
        within_target = [t for t in st.turnarounds if t <= p.truck_turnaround_target_minutes]
        sla_ok = [c for c in st.cycle_times if c <= p.order_sla_hours * 60]
        return {
            "inbound_trucks_arrived": float(st.trucks_arrived),
            "inbound_trucks_completed": float(len(st.turnarounds)),
            "avg_dock_wait_minutes": _mean(st.dock_waits),
            "p95_dock_wait_minutes": _pct(st.dock_waits, 95),
            "max_dock_wait_minutes": max(st.dock_waits) if st.dock_waits else None,
            "avg_truck_turnaround_minutes": _mean(st.turnarounds),
            "truck_turnaround_within_target_pct": 100 * len(within_target) / len(st.turnarounds)
            if st.turnarounds else None,
            "orders_received": float(st.orders_received),
            "orders_dispatched": float(len(st.cycle_times)),
            "orders_open_at_end": float(self.orders_in_system),
            "avg_order_cycle_hours": _mean([c / 60 for c in st.cycle_times]),
            "p95_order_cycle_hours": _pct([c / 60 for c in st.cycle_times], 95),
            # SLA attainment counts orders still open at the end as misses once older than the SLA
            "order_sla_attainment_pct": 100 * len(sla_ok) / st.orders_received if st.orders_received else None,
            "avg_pick_wait_minutes": _mean(st.pick_waits),
            "avg_load_wait_minutes": _mean(st.load_waits),
            "dock_utilization_pct": 100 * self.t_docks.mean(end) / p.dock_doors,
            "forklift_utilization_pct": 100 * fl_work / p.forklifts,
            "forklift_availability_pct": 100 * (1 - fl_down / p.forklifts),
            "picker_utilization_pct": 100 * self.t_pickers.mean(end) / p.pickers,
            "forklift_breakdowns": float(st.breakdowns),
            "forklift_downtime_hours": st.downtime / 60,
            "avg_dock_queue_length": self.t_dockq.mean(end),
            "max_dock_queue_length": float(self.t_dockq.max),
            "avg_pick_queue_length": self.t_pickq.mean(end),
            "max_pick_queue_length": float(self.t_pickq.max),
            "pallets_received_per_day": st.pallets_received / observed_days,
            "pallets_shipped_per_day": st.pallets_shipped / observed_days,
        }


def _poisson(rng: random.Random, lam: float) -> int:
    if lam > 30:  # normal approximation for large means
        return max(0, int(round(rng.gauss(lam, math.sqrt(lam)))))
    threshold, k, prod = math.exp(-lam), 0, rng.random()
    while prod > threshold:
        k += 1
        prod *= rng.random()
    return k


def _mean(xs: list[float]) -> float | None:
    return float(np.mean(xs)) if xs else None


def _pct(xs: list[float], q: float) -> float | None:
    return float(np.percentile(xs, q)) if xs else None
