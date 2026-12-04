"""Contracts for POST /compute/geospatial."""

from __future__ import annotations

from typing import Literal

from pydantic import Field

from app.schemas.common import ComputeMeta, GeoPoint, StrictModel


class WeightedPoint(GeoPoint):
    weight: float = Field(default=1.0, ge=0, description="e.g. annual demand, tons")


class GeospatialRequest(StrictModel):
    operation: Literal["distance_matrix", "center_of_gravity", "coverage"]
    origins: list[GeoPoint] = Field(default_factory=list, max_length=500)
    destinations: list[WeightedPoint] = Field(default_factory=list, max_length=5000)
    circuity_factor: float = Field(default=1.17, ge=1.0, le=2.0)
    service_radius_miles: float = Field(default=500, gt=0)
    centers: int = Field(default=1, ge=1, le=20, description="center_of_gravity: number of centres (k)")
    seed: int = 11


class DistanceRow(StrictModel):
    origin_code: str
    distances_miles: dict[str, float]


class GravityCenter(StrictModel):
    index: int
    latitude: float
    longitude: float
    assigned_weight: float
    assigned_codes: list[str]
    weighted_avg_miles: float
    nearest_origin_code: str | None
    nearest_origin_miles: float | None


class CoverageRow(StrictModel):
    origin_code: str
    covered_weight: float
    covered_pct: float
    covered_codes: list[str]


class GeospatialResponse(StrictModel):
    operation: str
    distance_matrix: list[DistanceRow] | None = None
    centers: list[GravityCenter] | None = None
    coverage: list[CoverageRow] | None = None
    network_coverage_pct: float | None = None
    warnings: list[str]
    meta: ComputeMeta
