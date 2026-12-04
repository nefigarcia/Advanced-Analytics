"""HTTP API. Compute endpoints are synchronous `def` handlers so FastAPI runs
them in its worker thread pool; horizontal scale comes from uvicorn workers /
container replicas. The service holds no job state — run IDs, statuses and
timeouts are owned by the caller (Next.js persists them in Postgres)."""

from __future__ import annotations

import time

from fastapi import APIRouter, Depends, HTTPException
from ortools.linear_solver import pywraplp

from app import __version__
from app.core.config import get_settings
from app.core.security import require_api_key
from app.forecasting.engine import forecast
from app.geospatial import analysis
from app.optimization.model import solve
from app.schemas.common import ComputeMeta
from app.schemas.forecasting import ForecastRequest, ForecastResponse
from app.schemas.geospatial import GeospatialRequest, GeospatialResponse
from app.schemas.optimization import OptimizationRequest, OptimizationResponse
from app.schemas.simulation import SimulationRequest, SimulationResponse
from app.simulation.runner import run_simulation

_STARTED = time.time()

public = APIRouter()
compute = APIRouter(prefix="/compute", dependencies=[Depends(require_api_key)], tags=["compute"])


@public.get("/health", tags=["ops"])
def health() -> dict:
    settings = get_settings()
    solvers = {name: pywraplp.Solver.CreateSolver(name) is not None for name in ("SCIP", "CBC")}
    return {
        "status": "ok",
        "service": "kingspan-sc-compute",
        "version": __version__,
        "uptime_seconds": round(time.time() - _STARTED, 1),
        "auth_mode": settings.auth_mode,
        "solvers": solvers,
        "stateless": True,
    }


@compute.post("/optimize", response_model=OptimizationResponse)
def optimize(req: OptimizationRequest) -> OptimizationResponse:
    settings = get_settings()
    if req.settings.time_limit_seconds > settings.max_solver_seconds:
        raise HTTPException(422, f"time_limit_seconds exceeds service maximum of {settings.max_solver_seconds}s")
    return solve(req)


@compute.post("/simulate", response_model=SimulationResponse)
def simulate(req: SimulationRequest) -> SimulationResponse:
    settings = get_settings()
    if req.replications > settings.max_simulation_replications:
        raise HTTPException(422, f"replications exceeds service maximum of {settings.max_simulation_replications}")
    return run_simulation(req)


@compute.post("/forecast", response_model=ForecastResponse)
def run_forecast(req: ForecastRequest) -> ForecastResponse:
    return forecast(req)


@compute.post("/geospatial", response_model=GeospatialResponse)
def geospatial(req: GeospatialRequest) -> GeospatialResponse:
    t0 = time.perf_counter()
    warnings: list[str] = []
    resp: dict = {"operation": req.operation}
    if req.operation == "distance_matrix":
        if not req.origins or not req.destinations:
            raise HTTPException(422, "distance_matrix requires origins and destinations")
        resp["distance_matrix"] = analysis.distance_matrix(req)
    elif req.operation == "center_of_gravity":
        if not req.destinations:
            raise HTTPException(422, "center_of_gravity requires weighted destinations")
        resp["centers"], warnings = analysis.center_of_gravity(req)
    else:
        if not req.origins or not req.destinations:
            raise HTTPException(422, "coverage requires origins and destinations")
        resp["coverage"], resp["network_coverage_pct"] = analysis.coverage(req)
    return GeospatialResponse(
        **resp,
        warnings=warnings,
        meta=ComputeMeta(
            compute_version=__version__,
            runtime_ms=int((time.perf_counter() - t0) * 1000),
            units={"distance": "statute miles (great-circle x circuity)", "weight": "as supplied"},
        ),
    )
