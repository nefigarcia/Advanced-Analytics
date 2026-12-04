"""HTTP API integration tests (FastAPI TestClient, real compute code paths)."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from tests.factories import base_payload

client = TestClient(app)
AUTH = {"X-API-Key": "test-key"}


def test_health_is_public():
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok" and body["stateless"] is True
    assert body["solvers"]["SCIP"] or body["solvers"]["CBC"]


def test_compute_requires_api_key():
    assert client.post("/compute/optimize", json=base_payload()).status_code == 401
    assert client.post("/compute/optimize", json=base_payload(), headers={"X-API-Key": "wrong"}).status_code == 401


def test_optimize_endpoint():
    r = client.post("/compute/optimize", json=base_payload(), headers=AUTH)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["solver_status"] == "OPTIMAL"
    assert abs(body["objective_value_usd"] - 550) < 1e-6
    assert body["meta"]["units"]["quantity"].startswith("short tons")


def test_optimize_validation_error_is_explicit():
    p = base_payload()
    p["warehouses"][0]["throughput_capacity_tons"] = -1
    r = client.post("/compute/optimize", json=p, headers=AUTH)
    assert r.status_code == 422
    assert "throughput_capacity_tons" in r.text


def test_simulate_endpoint():
    r = client.post("/compute/simulate", headers=AUTH,
                    json={"parameters": {"horizon_days": 4, "warmup_days": 1}, "replications": 2})
    assert r.status_code == 200, r.text
    body = r.json()
    assert len(body["replications"]) == 2
    assert body["summary"]["avg_dock_wait_minutes"]["n"] >= 1


def test_forecast_endpoint():
    values = [100 + 10 * (i % 12) for i in range(36)]
    r = client.post("/compute/forecast", headers=AUTH,
                    json={"series": [{"key": "x", "start": "2023-01", "values": values}], "horizon_months": 3})
    assert r.status_code == 200, r.text
    assert len(r.json()["series"][0]["points"]) == 3


def test_geospatial_endpoint():
    payload = {
        "operation": "center_of_gravity",
        "centers": 2,
        "origins": [{"code": "W", "latitude": 33.7, "longitude": -84.4}],
        "destinations": [
            {"code": "A", "latitude": 40.7, "longitude": -74.0, "weight": 10},
            {"code": "B", "latitude": 34.0, "longitude": -118.2, "weight": 10},
            {"code": "C", "latitude": 41.9, "longitude": -87.6, "weight": 5},
        ],
    }
    r = client.post("/compute/geospatial", headers=AUTH, json=payload)
    assert r.status_code == 200, r.text
    centers = r.json()["centers"]
    assert len(centers) == 2
    assert sum(c["assigned_weight"] for c in centers) == 25

    cov = client.post("/compute/geospatial", headers=AUTH, json={**payload, "operation": "coverage",
                                                                   "service_radius_miles": 900})
    assert cov.status_code == 200
    assert 0 <= cov.json()["network_coverage_pct"] <= 100
