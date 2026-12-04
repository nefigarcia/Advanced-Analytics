"""Optimization model validation: known optima, sensitivity to inputs, constraints."""

from __future__ import annotations

import itertools
import random

import pytest

from app.optimization.model import solve
from app.schemas.optimization import OptimizationRequest
from tests.factories import base_payload, cust, make, wh


def open_codes(res) -> set[str]:
    return {f.code for f in res.facilities if f.is_open}


def test_known_optimum_opens_candidate():
    res = solve(make())
    assert res.solver_status == "OPTIMAL" and res.is_optimal and res.has_solution
    assert res.objective_value_usd == pytest.approx(550)
    assert open_codes(res) == {"W1", "W2"}
    assert res.kpis.fulfillment_pct == pytest.approx(100)
    assert res.relative_gap is not None and res.relative_gap <= 1e-4


def test_cost_breakdown_reconciles_with_objective():
    res = solve(make())
    b = res.cost_breakdown
    parts = (b.fixed_facility_usd + b.annualized_capex_usd + b.annualized_closing_usd + b.inbound_transport_usd
             + b.outbound_transport_usd + b.handling_usd + b.inventory_carrying_usd + b.unmet_demand_penalty_usd)
    assert parts == pytest.approx(b.total_usd)
    assert b.total_usd == pytest.approx(res.objective_value_usd)
    assert b.outbound_transport_usd == pytest.approx(200)
    assert b.inbound_transport_usd == pytest.approx(200)
    assert not [w for w in res.warnings if "differs" in w]


def test_higher_facility_cost_changes_decision():
    res = solve(make(lambda p: wh(p, "W2").update(fixed_annual_cost_usd=2000)))
    assert open_codes(res) == {"W1"}
    assert res.objective_value_usd == pytest.approx(1400)


def test_demand_change_changes_decision():
    # C2 demand 2t: opening W2 costs 150+102+102=354 vs keeping W1 only 100+120+102=322
    res = solve(make(lambda p: cust(p, "C2")["demand_tons"].update(S1=2)))
    assert open_codes(res) == {"W1"}
    assert res.objective_value_usd == pytest.approx(322)


def test_demand_increase_increases_cost_monotonically():
    costs = []
    for q in (50, 100, 200, 400):
        costs.append(solve(make(lambda p, q=q: cust(p, "C1")["demand_tons"].update(S1=q))).objective_value_usd)
    assert costs == sorted(costs) and costs[0] < costs[-1]


def test_capacity_reduction_forces_opening():
    # W2 expensive (2000) — only opened if W1 cannot cover demand.
    def mut(p):
        wh(p, "W2")["fixed_annual_cost_usd"] = 2000
        wh(p, "W1")["throughput_capacity_tons"] = 150
    res = solve(make(mut))
    assert open_codes(res) == {"W1", "W2"}
    w1 = next(f for f in res.facilities if f.code == "W1")
    assert w1.throughput_tons <= 150 + 1e-6
    # once W2 is open each customer is served from its 1-mile warehouse: 100+2000 + 200 + 200
    assert res.objective_value_usd == pytest.approx(2500)
    assert w1.utilization_pct == pytest.approx(100 * 100 / 150, abs=0.01)


def test_unmet_demand_tradeoff_uses_penalty():
    def mut(p, penalty):
        wh(p, "W2")["fixed_annual_cost_usd"] = 2000
        wh(p, "W1")["throughput_capacity_tons"] = 150
        p["settings"].update(allow_unmet_demand=True, unmet_penalty_per_ton_usd=penalty)
    # Serving C2 from W1 costs 10 + 1 = $11/ton. Below that penalty all of C2 goes unmet ...
    cheapest = solve(make(lambda p: mut(p, 10)))
    assert cheapest.kpis.unmet_tons == pytest.approx(100)
    # ... above it W1 fills its remaining 50t and only the capacity shortfall is unmet:
    # 100 + C1 200 + 50*11 + 50*20 = 1850 < opening W2 (2500)
    cheap = solve(make(lambda p: mut(p, 20)))
    assert open_codes(cheap) == {"W1"}
    assert cheap.kpis.unmet_tons == pytest.approx(50)
    assert cheap.cost_breakdown.unmet_demand_penalty_usd == pytest.approx(1000)
    assert cheap.objective_value_usd == pytest.approx(1850)
    costly = solve(make(lambda p: mut(p, 5000)))
    assert costly.kpis.unmet_tons == pytest.approx(0)


def test_infeasible_reported_when_unmet_not_allowed():
    def mut(p):
        wh(p, "W1")["throughput_capacity_tons"] = 50
        wh(p, "W2")["throughput_capacity_tons"] = 50
    res = solve(make(mut))
    assert res.solver_status == "INFEASIBLE"
    assert not res.has_solution and res.flows == [] and res.objective_value_usd is None
    assert any("infeasible" in w.lower() for w in res.warnings)


def test_max_new_warehouses_zero():
    res = solve(make(lambda p: p["settings"].update(max_new_warehouses=0)))
    assert open_codes(res) == {"W1"}


def test_capital_budget_blocks_opening():
    def mut(p):
        wh(p, "W2")["opening_capex_usd"] = 1000  # 100/yr amortised; still attractive
        p["settings"]["capital_budget_usd"] = 500
    assert open_codes(solve(make(mut))) == {"W1"}
    assert open_codes(solve(make(lambda p: wh(p, "W2").update(opening_capex_usd=1000)))) == {"W1", "W2"}


def test_capex_is_annualised_in_objective():
    res = solve(make(lambda p: wh(p, "W2").update(opening_capex_usd=1000)))
    assert res.objective_value_usd == pytest.approx(650)
    assert res.kpis.investment_usd == pytest.approx(1000)


def test_product_compatibility():
    def mut(p):
        p["products"].append({"sku": "S2", "unit_value_usd_per_ton": 0})
        p["plants"][0]["products"] = ["S1", "S2"]
        cust(p, "C2")["demand_tons"] = {"S2": 100}
        wh(p, "W1")["products"] = ["S1", "S2"]
        wh(p, "W2")["products"] = ["S1"]  # W2 cannot stock S2
    res = solve(make(mut))
    assert res.solver_status == "OPTIMAL"
    out = [f for f in res.flows if f.leg == "OUTBOUND" and f.sku == "S2"]
    assert out and all(f.origin_code == "W1" for f in out)


def test_lane_restriction():
    def mut(p):
        p["lane_rules"].append({"leg": "OUTBOUND", "origin_code": "W2", "destination_code": "C2", "allowed": False})
    res = solve(make(mut))
    assert not any(f.origin_code == "W2" and f.destination_code == "C2" for f in res.flows)


def test_must_remain_open_and_closing():
    def mut(p):
        wh(p, "W1").update(must_remain_open=False, fixed_annual_cost_usd=5000)
        p["settings"]["allow_closing_existing"] = True
    res = solve(make(mut))
    assert open_codes(res) == {"W2"}
    assert res.kpis.existing_warehouses_closed == 1
    def mut2(p):
        mut(p)
        wh(p, "W1")["must_remain_open"] = True
    assert "W1" in open_codes(solve(make(mut2)))


def test_service_level_constraint():
    # W2 expensive, but 100% of demand must be within 5 miles → both must open
    def mut(p):
        wh(p, "W2")["fixed_annual_cost_usd"] = 2000
        p["settings"].update(service_radius_miles=5, min_service_level_pct=100)
    res = solve(make(mut))
    assert open_codes(res) == {"W1", "W2"}
    assert res.kpis.demand_within_service_radius_pct == pytest.approx(100)


def test_plant_capacity_limits_inbound():
    def mut(p):
        p["plants"].append({"code": "P2", "latitude": 30, "longitude": -90, "products": ["S1"]})
        p["plants"][0]["production_capacity_tons"] = {"S1": 120}
        p["lane_rules"] += [
            {"leg": "INBOUND", "origin_code": "P2", "destination_code": "W1", "distance_miles_override": 50},
            {"leg": "INBOUND", "origin_code": "P2", "destination_code": "W2", "distance_miles_override": 50},
        ]
    res = solve(make(mut))
    from_p = sum(f.tons for f in res.flows if f.leg == "INBOUND" and f.origin_code == "P")
    from_p2 = sum(f.tons for f in res.flows if f.leg == "INBOUND" and f.origin_code == "P2")
    assert from_p == pytest.approx(120) and from_p2 == pytest.approx(80)


def test_freight_multiplier_scales_transport_cost():
    base = solve(make())
    inflated = solve(make(lambda p: p["settings"].update(freight_multiplier=1.5)))
    assert inflated.cost_breakdown.outbound_transport_usd == pytest.approx(1.5 * base.cost_breakdown.outbound_transport_usd)


def test_flow_conservation_and_demand_satisfaction():
    res = solve(make())
    for w in ("W1", "W2"):
        inbound = sum(f.tons for f in res.flows if f.leg == "INBOUND" and f.destination_code == w)
        outbound = sum(f.tons for f in res.flows if f.leg == "OUTBOUND" and f.origin_code == w)
        assert inbound == pytest.approx(outbound)
    for c in ("C1", "C2"):
        assert sum(f.tons for f in res.flows if f.leg == "OUTBOUND" and f.destination_code == c) == pytest.approx(100)


def test_mip_matches_brute_force_enumeration():
    """On random instances, the MILP optimum equals the best of all forced open/closed configurations."""
    rng = random.Random(42)
    for _ in range(3):
        p = base_payload()
        p["lane_rules"] = []
        p["settings"]["circuity_factor"] = 1.17
        p["warehouses"] = [
            {"code": f"W{i}", "latitude": rng.uniform(30, 45), "longitude": rng.uniform(-120, -75),
             "status": "CANDIDATE", "fixed_annual_cost_usd": rng.uniform(5e4, 3e5),
             "handling_cost_per_ton_usd": rng.uniform(5, 15), "throughput_capacity_tons": rng.uniform(800, 2000),
             "opening_capex_usd": rng.uniform(0, 5e5), "products": ["S1"]}
            for i in range(4)
        ]
        p["customers"] = [
            {"code": f"C{j}", "latitude": rng.uniform(28, 47), "longitude": rng.uniform(-122, -72),
             "demand_tons": {"S1": rng.uniform(100, 600)}}
            for j in range(8)
        ]
        p["default_rates"]["outbound"]["rate_per_ton_mile_usd"] = 0.12
        p["default_rates"]["inbound"]["rate_per_ton_mile_usd"] = 0.08
        p["settings"]["allow_unmet_demand"] = True
        p["settings"]["unmet_penalty_per_ton_usd"] = 3000
        milp = solve(OptimizationRequest.model_validate(p))
        best = float("inf")
        for mask in itertools.product([0, 1], repeat=4):
            q = {**p, "warehouses": [dict(w, force_open=bool(b), force_closed=not b)
                                     for w, b in zip(p["warehouses"], mask)]}
            r = solve(OptimizationRequest.model_validate(q))
            if r.has_solution:
                best = min(best, r.objective_value_usd)
        assert milp.objective_value_usd == pytest.approx(best, rel=1e-4)


def test_request_validation_rejects_unknown_sku():
    p = base_payload()
    p["customers"][0]["demand_tons"] = {"NOPE": 10}
    with pytest.raises(ValueError):
        OptimizationRequest.model_validate(p)
