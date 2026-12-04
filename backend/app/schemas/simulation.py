"""Contracts for POST /compute/simulate (SimPy discrete-event warehouse model).

Time units are explicit in field names: _minutes, _hours, _days.
"""

from __future__ import annotations

from pydantic import Field, model_validator

from app.schemas.common import ComputeMeta, StrictModel


class SimulationParameters(StrictModel):
    horizon_days: float = Field(default=20, gt=0, le=120)
    warmup_days: float = Field(default=2, ge=0, le=30)
    operating_hours_per_day: float = Field(default=16, gt=0, le=24, description="Arrival window per day")

    dock_doors: int = Field(default=6, ge=1, le=200)
    forklifts: int = Field(default=4, ge=1, le=500)
    pickers: int = Field(default=4, ge=1, le=1000)

    inbound_trucks_per_day: float = Field(default=30, ge=0, le=2000)
    pallets_per_inbound_truck: float = Field(default=22, gt=0, le=60)
    unload_minutes_per_pallet: float = Field(default=2.2, gt=0, le=60)
    dock_setup_minutes: float = Field(default=12, ge=0, le=240, description="Positioning + paperwork per truck")

    orders_per_day: float = Field(default=36, ge=0, le=5000, description="Outbound orders (one truck each)")
    lines_per_order_mean: float = Field(default=8, gt=0, le=500)
    pick_minutes_per_line: float = Field(default=9, gt=0, le=240)
    pallets_per_order_mean: float = Field(default=18, gt=0, le=60)
    load_minutes_per_pallet: float = Field(default=2.0, gt=0, le=60)

    enable_breakdowns: bool = True
    forklift_mtbf_hours: float = Field(default=80, gt=0, le=10000, description="Mean time between failures")
    forklift_mttr_hours: float = Field(default=3, gt=0, le=500, description="Mean time to repair")

    processing_time_cv: float = Field(default=0.3, ge=0, le=2, description="Coefficient of variation of task times")
    order_sla_hours: float = Field(default=24, gt=0, le=720)
    truck_turnaround_target_minutes: float = Field(default=120, gt=0, le=2880)

    @model_validator(mode="after")
    def _check_horizon(self) -> "SimulationParameters":
        if self.warmup_days >= self.horizon_days:
            raise ValueError("warmup_days must be smaller than horizon_days")
        return self


class SimulationRequest(StrictModel):
    request_id: str | None = None
    parameters: SimulationParameters = Field(default_factory=SimulationParameters)
    replications: int = Field(default=10, ge=1, le=200)
    base_seed: int = Field(default=12345, ge=0, le=2**31 - 1)
    confidence_level: float = Field(default=0.95, gt=0.5, lt=1)
    include_time_series: bool = True


class MetricSummary(StrictModel):
    mean: float | None
    std: float | None
    ci_low: float | None
    ci_high: float | None
    min: float | None
    max: float | None
    n: int


class ReplicationResult(StrictModel):
    replication: int
    seed: int
    metrics: dict[str, float | None]
    events_processed: int


class TimeSeriesPoint(StrictModel):
    hour: float
    dock_queue: int
    docks_in_use: int
    forklifts_working: int
    forklifts_down: int
    pick_queue: int
    orders_in_system: int


class SimulationResponse(StrictModel):
    request_id: str | None
    replications: list[ReplicationResult]
    summary: dict[str, MetricSummary]
    metric_units: dict[str, str]
    bottleneck: str | None
    time_series: list[TimeSeriesPoint]
    confidence_level: float
    warnings: list[str]
    meta: ComputeMeta
