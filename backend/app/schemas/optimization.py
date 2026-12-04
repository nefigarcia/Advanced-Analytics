"""Contracts for POST /compute/optimize (capacitated facility location).

Units: quantities in short tons per year, distances in statute miles,
money in USD (annual unless stated as one-time).
"""

from __future__ import annotations

from typing import Literal

from pydantic import Field, model_validator

from app.schemas.common import Code, ComputeMeta, GeoPoint, StrictModel

LegType = Literal["INBOUND", "OUTBOUND"]
SolverStatus = Literal["OPTIMAL", "FEASIBLE", "INFEASIBLE", "UNBOUNDED", "ABNORMAL", "MODEL_INVALID", "NOT_SOLVED"]


class ProductIn(StrictModel):
    sku: Code
    unit_value_usd_per_ton: float = Field(ge=0, description="Inventory value used for carrying cost (USD/ton)")


class PlantIn(GeoPoint):
    products: list[Code] = Field(min_length=1, description="SKUs this plant produces")
    production_capacity_tons: dict[Code, float] = Field(
        default_factory=dict, description="Per-SKU annual production limit (tons/yr); missing SKU = unconstrained"
    )
    total_capacity_tons: float | None = Field(default=None, ge=0, description="Total annual production limit (tons/yr)")


class WarehouseIn(GeoPoint):
    name: str | None = None
    status: Literal["EXISTING", "CANDIDATE"]
    must_remain_open: bool = False
    force_open: bool = False
    force_closed: bool = False
    fixed_annual_cost_usd: float = Field(ge=0, description="Fixed operating cost when open (USD/yr)")
    handling_cost_per_ton_usd: float = Field(ge=0, description="Variable handling cost (USD/ton)")
    opening_capex_usd: float = Field(default=0, ge=0, description="One-time investment to open (USD)")
    closing_cost_usd: float = Field(default=0, ge=0, description="One-time cost to close an existing site (USD)")
    throughput_capacity_tons: float = Field(ge=0, description="Annual throughput capacity (tons/yr)")
    storage_capacity_tons: float | None = Field(default=None, ge=0, description="Static storage capacity (tons)")
    products: list[Code] = Field(min_length=1, description="SKUs this site may stock (product compatibility)")

    @model_validator(mode="after")
    def _check_forcing(self) -> "WarehouseIn":
        if self.force_open and self.force_closed:
            raise ValueError(f"Warehouse {self.code}: force_open and force_closed are mutually exclusive")
        if self.must_remain_open and self.force_closed:
            raise ValueError(f"Warehouse {self.code}: must_remain_open conflicts with force_closed")
        return self


class CustomerIn(GeoPoint):
    demand_tons: dict[Code, float] = Field(description="Annual demand per SKU (tons/yr)")


class FreightRateIn(StrictModel):
    rate_per_ton_mile_usd: float = Field(ge=0)
    fixed_per_ton_usd: float = Field(default=0, ge=0)
    fuel_surcharge_pct: float = Field(default=0, ge=0, le=200)


class DefaultRates(StrictModel):
    inbound: FreightRateIn
    outbound: FreightRateIn


class LaneRule(StrictModel):
    """Explicit lane: restriction (allowed=false) and/or rate/distance override."""

    leg: LegType
    origin_code: Code
    destination_code: Code
    allowed: bool = True
    rate: FreightRateIn | None = None
    distance_miles_override: float | None = Field(default=None, gt=0)
    transit_days_override: float | None = Field(default=None, ge=0)


class OptimizationSettings(StrictModel):
    allow_unmet_demand: bool = True
    unmet_penalty_per_ton_usd: float = Field(default=1500, ge=0)
    allow_closing_existing: bool = False
    max_new_warehouses: int | None = Field(default=None, ge=0)
    capital_budget_usd: float | None = Field(default=None, ge=0)
    max_lane_distance_miles: float | None = Field(default=None, gt=0, description="Hard limit on outbound lane length")
    service_radius_miles: float = Field(default=500, gt=0, description="Radius defining 'next-day' service")
    min_service_level_pct: float | None = Field(
        default=None, ge=0, le=100, description="Min % of total demand served from within service radius"
    )
    inventory_carrying_rate_pct: float = Field(default=22, ge=0, le=100, description="Annual % of inventory value")
    days_of_cover: float = Field(default=21, ge=0, le=365, description="Average inventory held, days of throughput")
    capex_amortization_years: float = Field(default=10, gt=0, le=50)
    freight_multiplier: float = Field(default=1.0, gt=0, le=10, description="Scenario freight inflation factor")
    circuity_factor: float = Field(default=1.17, ge=1.0, le=2.0, description="Road miles / great-circle miles")
    truck_miles_per_day: float = Field(default=500, gt=0)
    time_limit_seconds: float = Field(default=60, gt=0, le=3600)
    relative_mip_gap: float = Field(default=1e-4, ge=0, le=0.5)
    solver: Literal["SCIP", "CBC"] = "SCIP"


class OptimizationRequest(StrictModel):
    request_id: str | None = None
    products: list[ProductIn] = Field(min_length=1, max_length=200)
    plants: list[PlantIn] = Field(min_length=1, max_length=100)
    warehouses: list[WarehouseIn] = Field(min_length=1, max_length=300)
    customers: list[CustomerIn] = Field(min_length=1, max_length=3000)
    default_rates: DefaultRates
    lane_rules: list[LaneRule] = Field(default_factory=list, max_length=20000)
    settings: OptimizationSettings = Field(default_factory=OptimizationSettings)

    @model_validator(mode="after")
    def _check_references(self) -> "OptimizationRequest":
        skus = {p.sku for p in self.products}
        if len(skus) != len(self.products):
            raise ValueError("Duplicate product SKUs")
        codes = [p.code for p in self.plants] + [w.code for w in self.warehouses]
        if len(set(codes)) != len(codes):
            raise ValueError("Duplicate plant/warehouse codes")
        if len({c.code for c in self.customers}) != len(self.customers):
            raise ValueError("Duplicate customer codes")
        for node in [*self.plants, *self.warehouses]:
            unknown = set(node.products) - skus
            if unknown:
                raise ValueError(f"{node.code} references unknown SKUs: {sorted(unknown)}")
        for c in self.customers:
            unknown = set(c.demand_tons) - skus
            if unknown:
                raise ValueError(f"Customer {c.code} has demand for unknown SKUs: {sorted(unknown)}")
            if any(v < 0 for v in c.demand_tons.values()):
                raise ValueError(f"Customer {c.code} has negative demand")
        return self


class FacilityResult(StrictModel):
    code: Code
    name: str | None
    status: Literal["EXISTING", "CANDIDATE"]
    is_open: bool
    newly_opened: bool
    closed: bool
    throughput_tons: float
    capacity_tons: float
    utilization_pct: float
    storage_required_tons: float
    storage_capacity_tons: float | None
    storage_utilization_pct: float | None
    customers_served: int
    fixed_cost_usd: float
    annualized_capex_usd: float
    closing_cost_annualized_usd: float
    handling_cost_usd: float
    inventory_carrying_cost_usd: float
    outbound_transport_cost_usd: float
    inbound_transport_cost_usd: float
    capex_usd: float


class FlowResult(StrictModel):
    leg: LegType
    origin_code: Code
    destination_code: Code
    sku: Code
    tons: float
    distance_miles: float
    transit_days: float
    cost_per_ton_usd: float
    transport_cost_usd: float


class UnmetDemand(StrictModel):
    customer_code: Code
    sku: Code
    tons: float


class CostBreakdown(StrictModel):
    fixed_facility_usd: float
    annualized_capex_usd: float
    annualized_closing_usd: float
    inbound_transport_usd: float
    outbound_transport_usd: float
    handling_usd: float
    inventory_carrying_usd: float
    unmet_demand_penalty_usd: float
    total_usd: float


class OptimizationKpis(StrictModel):
    total_demand_tons: float
    served_tons: float
    unmet_tons: float
    fulfillment_pct: float
    open_warehouses: int
    new_warehouses_opened: int
    existing_warehouses_closed: int
    investment_usd: float
    weighted_avg_outbound_miles: float
    demand_within_service_radius_pct: float
    weighted_avg_transit_days: float
    avg_warehouse_utilization_pct: float
    logistics_cost_per_ton_usd: float


class ModelStats(StrictModel):
    variables: int
    binary_variables: int
    constraints: int
    outbound_arcs: int
    inbound_arcs: int


class OptimizationResponse(StrictModel):
    request_id: str | None
    solver_status: SolverStatus
    solver_name: str
    is_optimal: bool
    has_solution: bool
    objective_value_usd: float | None
    best_bound_usd: float | None
    relative_gap: float | None
    solve_time_ms: int
    model_stats: ModelStats
    cost_breakdown: CostBreakdown | None
    kpis: OptimizationKpis | None
    facilities: list[FacilityResult]
    flows: list[FlowResult]
    unmet_demand: list[UnmetDemand]
    warnings: list[str]
    meta: ComputeMeta
