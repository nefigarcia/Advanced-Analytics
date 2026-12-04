"""Small hand-computable optimization instances.

Distances are pinned with lane overrides and freight is $1/ton-mile, so the
optimal cost of each configuration can be computed by hand:

            C1 (100t)   C2 (100t)
    W1 (existing)  1 mi       10 mi
    W2 (candidate) 10 mi       1 mi
    plant P -> W1 / W2: 1 mi each

    open W1 only : fixed 100        + outbound 100*1 + 100*10 + inbound 200 = 1400
    open W1 + W2 : fixed 100 + 50   + outbound 100*1 + 100*1  + inbound 200 =  550
"""

from __future__ import annotations

import copy

from app.schemas.optimization import OptimizationRequest

OUT = {("W1", "C1"): 1, ("W1", "C2"): 10, ("W2", "C1"): 10, ("W2", "C2"): 1}
IN = {("P", "W1"): 1, ("P", "W2"): 1}


def base_payload() -> dict:
    return {
        "products": [{"sku": "S1", "unit_value_usd_per_ton": 0}],
        "plants": [{"code": "P", "latitude": 35.0, "longitude": -95.0, "products": ["S1"]}],
        "warehouses": [
            {"code": "W1", "latitude": 35.0, "longitude": -96.0, "status": "EXISTING", "must_remain_open": True,
             "fixed_annual_cost_usd": 100, "handling_cost_per_ton_usd": 0, "throughput_capacity_tons": 1000,
             "products": ["S1"]},
            {"code": "W2", "latitude": 36.0, "longitude": -90.0, "status": "CANDIDATE",
             "fixed_annual_cost_usd": 50, "handling_cost_per_ton_usd": 0, "throughput_capacity_tons": 1000,
             "products": ["S1"]},
        ],
        "customers": [
            {"code": "C1", "latitude": 35.0, "longitude": -97.0, "demand_tons": {"S1": 100}},
            {"code": "C2", "latitude": 36.0, "longitude": -89.0, "demand_tons": {"S1": 100}},
        ],
        "default_rates": {
            "inbound": {"rate_per_ton_mile_usd": 1.0},
            "outbound": {"rate_per_ton_mile_usd": 1.0},
        },
        "lane_rules": [
            {"leg": "OUTBOUND", "origin_code": o, "destination_code": d, "distance_miles_override": m}
            for (o, d), m in OUT.items()
        ]
        + [
            {"leg": "INBOUND", "origin_code": o, "destination_code": d, "distance_miles_override": m}
            for (o, d), m in IN.items()
        ],
        "settings": {
            "allow_unmet_demand": False,
            "inventory_carrying_rate_pct": 0,
            "days_of_cover": 0,
            "capex_amortization_years": 10,
            "circuity_factor": 1.0,
        },
    }


def make(mutator=None) -> OptimizationRequest:
    p = copy.deepcopy(base_payload())
    if mutator:
        mutator(p)
    return OptimizationRequest.model_validate(p)


def wh(p: dict, code: str) -> dict:
    return next(w for w in p["warehouses"] if w["code"] == code)


def cust(p: dict, code: str) -> dict:
    return next(c for c in p["customers"] if c["code"] == code)
