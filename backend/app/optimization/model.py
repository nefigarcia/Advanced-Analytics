"""Two-echelon, multi-product capacitated facility-location MILP (OR-Tools).

    plants --(z: inbound tons)--> warehouses --(x: outbound tons)--> demand regions

Decision variables
    y[w]      binary   warehouse w is open
    x[w,c,p]  >= 0     tons of SKU p shipped w -> customer c per year
    z[m,w,p]  >= 0     tons of SKU p shipped plant m -> w per year
    u[c,p]    >= 0     unmet demand (only when allowed)

Objective (USD/yr)
    sum_w (F_w + K_w/A) y_w  + sum_{w existing} (CL_w/A)(1 - y_w)
  + sum (out_cost + handling + carrying) x  + sum in_cost z  + sum penalty u

See docs/mathematical-model.md for the full formulation.
"""

from __future__ import annotations

import math
import time
from dataclasses import dataclass, field

import numpy as np
from ortools.linear_solver import pywraplp

from app import __version__
from app.geospatial.distance import road_miles_matrix, transit_days
from app.schemas.common import ComputeMeta
from app.schemas.optimization import (
    CostBreakdown,
    FacilityResult,
    FlowResult,
    FreightRateIn,
    LaneRule,
    ModelStats,
    OptimizationKpis,
    OptimizationRequest,
    OptimizationResponse,
    UnmetDemand,
)

EPS = 1e-6
UNITS = {
    "quantity": "short tons per year",
    "distance": "statute miles (great-circle x circuity unless overridden)",
    "money": "USD per year (capex: one-time USD)",
    "transit": "days",
}

_STATUS = {
    pywraplp.Solver.OPTIMAL: "OPTIMAL",
    pywraplp.Solver.FEASIBLE: "FEASIBLE",
    pywraplp.Solver.INFEASIBLE: "INFEASIBLE",
    pywraplp.Solver.UNBOUNDED: "UNBOUNDED",
    pywraplp.Solver.ABNORMAL: "ABNORMAL",
    pywraplp.Solver.MODEL_INVALID: "MODEL_INVALID",
    pywraplp.Solver.NOT_SOLVED: "NOT_SOLVED",
}


@dataclass
class Arc:
    leg: str
    origin: str
    dest: str
    sku: str
    miles: float
    days: float
    cost_per_ton: float  # transport only
    var: pywraplp.Variable | None = None


@dataclass
class _Model:
    solver: pywraplp.Solver
    y: dict[str, pywraplp.Variable] = field(default_factory=dict)
    y_fixed: dict[str, int] = field(default_factory=dict)
    out_arcs: list[Arc] = field(default_factory=list)
    in_arcs: list[Arc] = field(default_factory=list)
    u: dict[tuple[str, str], pywraplp.Variable] = field(default_factory=dict)


def _lane_cost(rate: FreightRateIn, miles: float, multiplier: float) -> float:
    return (rate.rate_per_ton_mile_usd * miles * (1 + rate.fuel_surcharge_pct / 100) + rate.fixed_per_ton_usd) * multiplier


def _create_solver(name: str) -> tuple[pywraplp.Solver, str, list[str]]:
    warnings: list[str] = []
    for candidate in [name, "SCIP", "CBC"]:
        solver = pywraplp.Solver.CreateSolver(candidate)
        if solver is not None:
            if candidate != name:
                warnings.append(f"Solver {name} unavailable; fell back to {candidate}")
            return solver, candidate, warnings
    raise RuntimeError("No MILP solver (SCIP/CBC) available in this OR-Tools build")


def solve(req: OptimizationRequest) -> OptimizationResponse:
    t0 = time.perf_counter()
    s = req.settings
    warnings: list[str] = []
    solver, solver_name, w0 = _create_solver(s.solver)
    warnings += w0
    m = _Model(solver=solver)

    sku_value = {p.sku: p.unit_value_usd_per_ton for p in req.products}
    whs = {w.code: w for w in req.warehouses}
    rules: dict[tuple[str, str, str], LaneRule] = {(r.leg, r.origin_code, r.destination_code): r for r in req.lane_rules}
    amort = s.capex_amortization_years
    carry_factor = (s.inventory_carrying_rate_pct / 100) * (s.days_of_cover / 365)

    demand = {(c.code, sku): q for c in req.customers for sku, q in c.demand_tons.items() if q > EPS}
    total_demand = sum(demand.values())
    if total_demand <= 0:
        warnings.append("Total demand is zero; the optimal network serves nothing.")

    # ---- y: facility open decisions -------------------------------------------------
    for w in req.warehouses:
        fixed: int | None = None
        if w.force_closed:
            fixed = 0
        elif w.force_open or w.must_remain_open:
            fixed = 1
        elif w.status == "EXISTING" and not s.allow_closing_existing:
            fixed = 1
        if fixed is None:
            m.y[w.code] = solver.BoolVar(f"y[{w.code}]")
        else:
            m.y_fixed[w.code] = fixed

    def y_expr(code: str):
        return m.y[code] if code in m.y else m.y_fixed[code]

    # ---- arcs -----------------------------------------------------------------------
    out_dist = road_miles_matrix(req.warehouses, req.customers, s.circuity_factor)
    in_dist = road_miles_matrix(req.plants, req.warehouses, s.circuity_factor)
    blocked_by_distance = 0

    for i, w in enumerate(req.warehouses):
        if m.y_fixed.get(w.code) == 0:
            continue
        w_skus = set(w.products)
        for j, c in enumerate(req.customers):
            rule = rules.get(("OUTBOUND", w.code, c.code))
            if rule is not None and not rule.allowed:
                continue
            miles = rule.distance_miles_override if rule and rule.distance_miles_override else float(out_dist[i, j])
            if s.max_lane_distance_miles is not None and miles > s.max_lane_distance_miles:
                blocked_by_distance += 1
                continue
            days = (
                rule.transit_days_override
                if rule and rule.transit_days_override is not None
                else transit_days(miles, s.truck_miles_per_day)
            )
            rate = rule.rate if rule and rule.rate else req.default_rates.outbound
            cost = _lane_cost(rate, miles, s.freight_multiplier)
            for sku in c.demand_tons:
                if sku in w_skus and (c.code, sku) in demand:
                    m.out_arcs.append(Arc("OUTBOUND", w.code, c.code, sku, miles, days, cost))

    for i, p in enumerate(req.plants):
        p_skus = set(p.products)
        for j, w in enumerate(req.warehouses):
            if m.y_fixed.get(w.code) == 0:
                continue
            rule = rules.get(("INBOUND", p.code, w.code))
            if rule is not None and not rule.allowed:
                continue
            miles = rule.distance_miles_override if rule and rule.distance_miles_override else float(in_dist[i, j])
            days = (
                rule.transit_days_override
                if rule and rule.transit_days_override is not None
                else transit_days(miles, s.truck_miles_per_day)
            )
            rate = rule.rate if rule and rule.rate else req.default_rates.inbound
            cost = _lane_cost(rate, miles, s.freight_multiplier)
            for sku in p_skus & set(w.products):
                m.in_arcs.append(Arc("INBOUND", p.code, w.code, sku, miles, days, cost))

    if blocked_by_distance:
        warnings.append(f"{blocked_by_distance} outbound lanes exceed max_lane_distance_miles and were excluded.")

    # ---- variables ------------------------------------------------------------------
    for k, a in enumerate(m.out_arcs):
        a.var = solver.NumVar(0, demand[(a.dest, a.sku)], f"x{k}")
    for k, a in enumerate(m.in_arcs):
        a.var = solver.NumVar(0, solver.infinity(), f"z{k}")
    for key in demand:
        if s.allow_unmet_demand:
            m.u[key] = solver.NumVar(0, demand[key], f"u[{key[0]},{key[1]}]")

    # index helpers
    out_by_demand: dict[tuple[str, str], list[Arc]] = {}
    out_by_wh: dict[str, list[Arc]] = {}
    out_by_wh_sku: dict[tuple[str, str], list[Arc]] = {}
    for a in m.out_arcs:
        out_by_demand.setdefault((a.dest, a.sku), []).append(a)
        out_by_wh.setdefault(a.origin, []).append(a)
        out_by_wh_sku.setdefault((a.origin, a.sku), []).append(a)
    in_by_wh_sku: dict[tuple[str, str], list[Arc]] = {}
    in_by_plant: dict[str, list[Arc]] = {}
    in_by_plant_sku: dict[tuple[str, str], list[Arc]] = {}
    for a in m.in_arcs:
        in_by_wh_sku.setdefault((a.dest, a.sku), []).append(a)
        in_by_plant.setdefault(a.origin, []).append(a)
        in_by_plant_sku.setdefault((a.origin, a.sku), []).append(a)

    # ---- constraints ----------------------------------------------------------------
    # (1) demand satisfaction
    unreachable = []
    for key, q in demand.items():
        arcs = out_by_demand.get(key, [])
        expr = sum(a.var for a in arcs)
        if key in m.u:
            expr = expr + m.u[key]
        if not arcs and key not in m.u:
            unreachable.append(key)
        solver.Add(expr == q, f"demand[{key[0]},{key[1]}]")
    if unreachable:
        warnings.append(
            f"{len(unreachable)} customer/SKU demands have no feasible supplying lane and unmet demand is "
            f"disallowed; the model is infeasible (e.g. {unreachable[0][0]}/{unreachable[0][1]})."
        )

    # (2) flow conservation at warehouses, per SKU
    for (wcode, sku), arcs in out_by_wh_sku.items():
        inflow = in_by_wh_sku.get((wcode, sku), [])
        solver.Add(sum(a.var for a in inflow) == sum(a.var for a in arcs), f"balance[{wcode},{sku}]")
    for (wcode, sku), arcs in in_by_wh_sku.items():
        if (wcode, sku) not in out_by_wh_sku:  # inbound with no outbound use: force zero
            for a in arcs:
                a.var.SetUb(0)

    # (3) warehouse throughput capacity + activation; (4) storage capacity
    for w in req.warehouses:
        arcs = out_by_wh.get(w.code, [])
        if not arcs:
            continue
        throughput = sum(a.var for a in arcs)
        solver.Add(throughput <= w.throughput_capacity_tons * y_expr(w.code), f"cap[{w.code}]")
        if w.storage_capacity_tons is not None and s.days_of_cover > 0:
            solver.Add(
                throughput * (s.days_of_cover / 365) <= w.storage_capacity_tons * y_expr(w.code),
                f"storage[{w.code}]",
            )
        if w.code in m.y:  # strong linking cuts x <= d * y
            for a in arcs:
                solver.Add(a.var <= demand[(a.dest, a.sku)] * m.y[w.code])

    # (5) plant production capacity
    for p in req.plants:
        for sku, cap in p.production_capacity_tons.items():
            arcs = in_by_plant_sku.get((p.code, sku), [])
            if arcs:
                solver.Add(sum(a.var for a in arcs) <= cap, f"plantcap[{p.code},{sku}]")
        if p.total_capacity_tons is not None and in_by_plant.get(p.code):
            solver.Add(sum(a.var for a in in_by_plant[p.code]) <= p.total_capacity_tons, f"plantcap[{p.code}]")

    # (6) maximum new warehouses, (7) capital budget
    candidates = [w for w in req.warehouses if w.status == "CANDIDATE"]
    if s.max_new_warehouses is not None:
        solver.Add(sum(y_expr(w.code) for w in candidates) <= s.max_new_warehouses, "max_new")
    if s.capital_budget_usd is not None:
        solver.Add(sum(w.opening_capex_usd * y_expr(w.code) for w in candidates) <= s.capital_budget_usd, "budget")

    # (8) delivery service level
    if s.min_service_level_pct is not None and total_demand > 0:
        near = [a.var for a in m.out_arcs if a.miles <= s.service_radius_miles]
        solver.Add(sum(near) >= (s.min_service_level_pct / 100) * total_demand, "service_level")

    # ---- objective ------------------------------------------------------------------
    obj = solver.Objective()
    for w in req.warehouses:
        annual_open = w.fixed_annual_cost_usd + (w.opening_capex_usd / amort if w.status == "CANDIDATE" else 0)
        closing = w.closing_cost_usd / amort if w.status == "EXISTING" else 0.0
        if w.code in m.y:
            obj.SetCoefficient(m.y[w.code], annual_open - closing)
    for a in m.out_arcs:
        w = whs[a.origin]
        obj.SetCoefficient(a.var, a.cost_per_ton + w.handling_cost_per_ton_usd + carry_factor * sku_value[a.sku])
    for a in m.in_arcs:
        obj.SetCoefficient(a.var, a.cost_per_ton)
    for v in m.u.values():
        obj.SetCoefficient(v, s.unmet_penalty_per_ton_usd)
    # constant terms (fixed-open / fixed-closed sites) are added back after solve
    obj.SetMinimization()

    # ---- solve ----------------------------------------------------------------------
    time_limit = min(s.time_limit_seconds, 3600)
    solver.SetTimeLimit(int(time_limit * 1000))
    params = pywraplp.MPSolverParameters()
    params.SetDoubleParam(pywraplp.MPSolverParameters.RELATIVE_MIP_GAP, s.relative_mip_gap)
    stats = ModelStats(
        variables=solver.NumVariables(),
        binary_variables=len(m.y),
        constraints=solver.NumConstraints(),
        outbound_arcs=len(m.out_arcs),
        inbound_arcs=len(m.in_arcs),
    )
    t_solve = time.perf_counter()
    status_code = solver.Solve(params)
    solve_ms = int((time.perf_counter() - t_solve) * 1000)
    status = _STATUS.get(status_code, "ABNORMAL")
    has_solution = status in ("OPTIMAL", "FEASIBLE")
    if status == "FEASIBLE":
        warnings.append(f"Time limit ({time_limit:.0f}s) reached before proving optimality; solution is feasible only.")

    meta = lambda: ComputeMeta(  # noqa: E731
        compute_version=__version__, runtime_ms=int((time.perf_counter() - t0) * 1000), units=UNITS
    )
    if not has_solution:
        if status == "INFEASIBLE":
            warnings.append(
                "Model is infeasible: demand cannot be met under capacity/lane/budget/service constraints. "
                "Allow unmet demand or relax constraints."
            )
        return OptimizationResponse(
            request_id=req.request_id, solver_status=status, solver_name=solver_name, is_optimal=False,
            has_solution=False, objective_value_usd=None, best_bound_usd=None, relative_gap=None,
            solve_time_ms=solve_ms, model_stats=stats, cost_breakdown=None, kpis=None, facilities=[],
            flows=[], unmet_demand=[], warnings=warnings, meta=meta(),
        )

    # ---- extract solution ------------------------------------------------------------
    def is_open(code: str) -> bool:
        return m.y_fixed[code] == 1 if code in m.y_fixed else m.y[code].solution_value() > 0.5

    constant = 0.0
    for w in req.warehouses:
        if w.code in m.y_fixed:
            if m.y_fixed[w.code] == 1:
                constant += w.fixed_annual_cost_usd + (w.opening_capex_usd / amort if w.status == "CANDIDATE" else 0)
            elif w.status == "EXISTING":
                constant += w.closing_cost_usd / amort
        elif w.status == "EXISTING":
            constant += w.closing_cost_usd / amort  # objective coefficient was (open - closing)
    objective = obj.Value() + constant
    best_bound = obj.BestBound() + constant if stats.binary_variables else objective
    gap = abs(objective - best_bound) / max(abs(objective), 1e-9) if objective else 0.0

    flows: list[FlowResult] = []
    per_wh: dict[str, dict[str, float]] = {
        w.code: {"tp": 0.0, "out": 0.0, "in": 0.0, "hand": 0.0, "inv": 0.0, "cust": set()}  # type: ignore[dict-item]
        for w in req.warehouses
    }
    served = 0.0
    weighted_miles = 0.0
    weighted_days = 0.0
    near_tons = 0.0
    for a in m.out_arcs:
        q = a.var.solution_value()
        if q <= EPS:
            continue
        w = whs[a.origin]
        cost = q * a.cost_per_ton
        flows.append(FlowResult(leg="OUTBOUND", origin_code=a.origin, destination_code=a.dest, sku=a.sku,
                                tons=round(q, 4), distance_miles=round(a.miles, 1), transit_days=a.days,
                                cost_per_ton_usd=round(a.cost_per_ton, 4), transport_cost_usd=round(cost, 2)))
        r = per_wh[a.origin]
        r["tp"] += q
        r["out"] += cost
        r["hand"] += q * w.handling_cost_per_ton_usd
        r["inv"] += q * carry_factor * sku_value[a.sku]
        r["cust"].add(a.dest)  # type: ignore[union-attr]
        served += q
        weighted_miles += q * a.miles
        weighted_days += q * a.days
        if a.miles <= s.service_radius_miles:
            near_tons += q
    for a in m.in_arcs:
        q = a.var.solution_value()
        if q <= EPS:
            continue
        cost = q * a.cost_per_ton
        flows.append(FlowResult(leg="INBOUND", origin_code=a.origin, destination_code=a.dest, sku=a.sku,
                                tons=round(q, 4), distance_miles=round(a.miles, 1), transit_days=a.days,
                                cost_per_ton_usd=round(a.cost_per_ton, 4), transport_cost_usd=round(cost, 2)))
        per_wh[a.dest]["in"] += cost

    unmet = [
        UnmetDemand(customer_code=k[0], sku=k[1], tons=round(v.solution_value(), 4))
        for k, v in m.u.items()
        if v.solution_value() > EPS
    ]
    unmet_tons = sum(x.tons for x in unmet)

    facilities: list[FacilityResult] = []
    fixed_total = capex_ann_total = closing_total = investment = 0.0
    utils = []
    for w in req.warehouses:
        open_ = is_open(w.code)
        r = per_wh[w.code]
        fixed = w.fixed_annual_cost_usd if open_ else 0.0
        capex_ann = w.opening_capex_usd / amort if open_ and w.status == "CANDIDATE" else 0.0
        closing_ann = w.closing_cost_usd / amort if (not open_ and w.status == "EXISTING") else 0.0
        capex = w.opening_capex_usd if open_ and w.status == "CANDIDATE" else 0.0
        fixed_total += fixed
        capex_ann_total += capex_ann
        closing_total += closing_ann
        investment += capex
        util = 100 * r["tp"] / w.throughput_capacity_tons if w.throughput_capacity_tons > 0 else 0.0
        if open_:
            utils.append(util)
        storage_req = r["tp"] * s.days_of_cover / 365
        facilities.append(FacilityResult(
            code=w.code, name=w.name, status=w.status, is_open=open_,
            newly_opened=open_ and w.status == "CANDIDATE", closed=(not open_) and w.status == "EXISTING",
            throughput_tons=round(r["tp"], 3), capacity_tons=w.throughput_capacity_tons,
            utilization_pct=round(util, 2), storage_required_tons=round(storage_req, 2),
            storage_capacity_tons=w.storage_capacity_tons,
            storage_utilization_pct=round(100 * storage_req / w.storage_capacity_tons, 2)
            if w.storage_capacity_tons else None,
            customers_served=len(r["cust"]),  # type: ignore[arg-type]
            fixed_cost_usd=round(fixed, 2), annualized_capex_usd=round(capex_ann, 2),
            closing_cost_annualized_usd=round(closing_ann, 2), handling_cost_usd=round(r["hand"], 2),
            inventory_carrying_cost_usd=round(r["inv"], 2), outbound_transport_cost_usd=round(r["out"], 2),
            inbound_transport_cost_usd=round(r["in"], 2), capex_usd=round(capex, 2),
        ))

    out_cost = sum(f.outbound_transport_cost_usd for f in facilities)
    in_cost = sum(f.inbound_transport_cost_usd for f in facilities)
    hand = sum(f.handling_cost_usd for f in facilities)
    inv = sum(f.inventory_carrying_cost_usd for f in facilities)
    penalty = unmet_tons * s.unmet_penalty_per_ton_usd
    total = fixed_total + capex_ann_total + closing_total + out_cost + in_cost + hand + inv + penalty
    if not math.isclose(total, objective, rel_tol=1e-4, abs_tol=1.0):
        warnings.append(f"Reconciled cost {total:,.0f} differs from solver objective {objective:,.0f}.")

    breakdown = CostBreakdown(
        fixed_facility_usd=round(fixed_total, 2), annualized_capex_usd=round(capex_ann_total, 2),
        annualized_closing_usd=round(closing_total, 2), inbound_transport_usd=round(in_cost, 2),
        outbound_transport_usd=round(out_cost, 2), handling_usd=round(hand, 2),
        inventory_carrying_usd=round(inv, 2), unmet_demand_penalty_usd=round(penalty, 2), total_usd=round(total, 2),
    )
    kpis = OptimizationKpis(
        total_demand_tons=round(total_demand, 3), served_tons=round(served, 3), unmet_tons=round(unmet_tons, 3),
        fulfillment_pct=round(100 * served / total_demand, 3) if total_demand else 100.0,
        open_warehouses=sum(1 for f in facilities if f.is_open),
        new_warehouses_opened=sum(1 for f in facilities if f.newly_opened),
        existing_warehouses_closed=sum(1 for f in facilities if f.closed),
        investment_usd=round(investment, 2),
        weighted_avg_outbound_miles=round(weighted_miles / served, 1) if served else 0.0,
        demand_within_service_radius_pct=round(100 * near_tons / total_demand, 2) if total_demand else 0.0,
        weighted_avg_transit_days=round(weighted_days / served, 3) if served else 0.0,
        avg_warehouse_utilization_pct=round(float(np.mean(utils)), 2) if utils else 0.0,
        logistics_cost_per_ton_usd=round((total - penalty) / served, 2) if served else 0.0,
    )
    if unmet_tons > EPS:
        warnings.append(f"{unmet_tons:,.0f} tons of demand unmet (penalised at ${s.unmet_penalty_per_ton_usd:,.0f}/ton).")
    for f in facilities:
        if f.is_open and f.utilization_pct > 95:
            warnings.append(f"{f.code} is at {f.utilization_pct:.1f}% of throughput capacity.")

    flows.sort(key=lambda f: (f.leg, f.origin_code, f.destination_code, f.sku))
    return OptimizationResponse(
        request_id=req.request_id, solver_status=status, solver_name=solver_name,
        is_optimal=status == "OPTIMAL", has_solution=True, objective_value_usd=round(objective, 2),
        best_bound_usd=round(best_bound, 2), relative_gap=round(gap, 8), solve_time_ms=solve_ms,
        model_stats=stats, cost_breakdown=breakdown, kpis=kpis, facilities=facilities, flows=flows,
        unmet_demand=unmet, warnings=warnings, meta=meta(),
    )
