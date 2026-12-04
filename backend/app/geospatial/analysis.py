"""Geospatial analyses: distance matrices, weighted centre-of-gravity, coverage."""

from __future__ import annotations

import numpy as np

from app.geospatial.distance import haversine_matrix
from app.schemas.geospatial import (
    CoverageRow,
    DistanceRow,
    GeospatialRequest,
    GravityCenter,
)


def distance_matrix(req: GeospatialRequest) -> list[DistanceRow]:
    if not req.origins or not req.destinations:
        return []
    d = req.circuity_factor * haversine_matrix(
        np.array([o.latitude for o in req.origins]),
        np.array([o.longitude for o in req.origins]),
        np.array([x.latitude for x in req.destinations]),
        np.array([x.longitude for x in req.destinations]),
    )
    return [
        DistanceRow(
            origin_code=o.code,
            distances_miles={x.code: round(float(d[i, j]), 2) for j, x in enumerate(req.destinations)},
        )
        for i, o in enumerate(req.origins)
    ]


def _weiszfeld(lat: np.ndarray, lon: np.ndarray, w: np.ndarray, iters: int = 200) -> tuple[float, float]:
    """Weighted geometric median (minimises sum of weighted great-circle distance).

    Iterates in lat/lon space with great-circle distances as weights, which is
    accurate at continental scale for siting purposes.
    """
    if w.sum() <= 0:
        return float(lat.mean()), float(lon.mean())
    y = np.array([np.average(lat, weights=w), np.average(lon, weights=w)])
    for _ in range(iters):
        dist = haversine_matrix(np.array([y[0]]), np.array([y[1]]), lat, lon)[0]
        dist = np.maximum(dist, 1e-6)
        coef = w / dist
        y_new = np.array([np.sum(coef * lat) / coef.sum(), np.sum(coef * lon) / coef.sum()])
        if np.abs(y_new - y).max() < 1e-7:
            y = y_new
            break
        y = y_new
    return float(y[0]), float(y[1])


def center_of_gravity(req: GeospatialRequest) -> tuple[list[GravityCenter], list[str]]:
    """Weighted k-median clustering (Lloyd iterations with Weiszfeld centres).

    k-means++ style deterministic seeding (req.seed) keeps results reproducible.
    """
    warnings: list[str] = []
    pts = [p for p in req.destinations if p.weight > 0]
    if not pts:
        return [], ["No destinations with positive weight"]
    k = min(req.centers, len(pts))
    if k < req.centers:
        warnings.append(f"Requested {req.centers} centres but only {len(pts)} weighted points; using {k}")
    lat = np.array([p.latitude for p in pts])
    lon = np.array([p.longitude for p in pts])
    w = np.array([p.weight for p in pts])
    rng = np.random.default_rng(req.seed)

    # weighted k-means++ seeding
    first = int(np.argmax(w))
    centers = [(lat[first], lon[first])]
    while len(centers) < k:
        d = haversine_matrix(lat, lon, np.array([c[0] for c in centers]), np.array([c[1] for c in centers])).min(axis=1)
        prob = w * d**2
        prob = prob / prob.sum() if prob.sum() > 0 else np.full(len(pts), 1 / len(pts))
        idx = int(rng.choice(len(pts), p=prob))
        centers.append((lat[idx], lon[idx]))

    assign = np.zeros(len(pts), dtype=int)
    for _ in range(100):
        d = haversine_matrix(lat, lon, np.array([c[0] for c in centers]), np.array([c[1] for c in centers]))
        new_assign = d.argmin(axis=1)
        new_centers = []
        for j in range(k):
            mask = new_assign == j
            new_centers.append(_weiszfeld(lat[mask], lon[mask], w[mask]) if mask.any() else centers[j])
        converged = np.array_equal(new_assign, assign) and np.allclose(new_centers, centers, atol=1e-6)
        assign, centers = new_assign, new_centers
        if converged:
            break

    origin_lat = np.array([o.latitude for o in req.origins])
    origin_lon = np.array([o.longitude for o in req.origins])
    result: list[GravityCenter] = []
    for j, (clat, clon) in enumerate(centers):
        mask = assign == j
        dist = req.circuity_factor * haversine_matrix(np.array([clat]), np.array([clon]), lat[mask], lon[mask])[0]
        weight = float(w[mask].sum())
        nearest_code, nearest_miles = None, None
        if len(req.origins):
            od = req.circuity_factor * haversine_matrix(np.array([clat]), np.array([clon]), origin_lat, origin_lon)[0]
            i = int(od.argmin())
            nearest_code, nearest_miles = req.origins[i].code, round(float(od[i]), 1)
        result.append(
            GravityCenter(
                index=j,
                latitude=round(clat, 5),
                longitude=round(clon, 5),
                assigned_weight=round(weight, 3),
                assigned_codes=[pts[i].code for i in np.flatnonzero(mask)],
                weighted_avg_miles=round(float(np.average(dist, weights=w[mask])) if weight > 0 else 0.0, 1),
                nearest_origin_code=nearest_code,
                nearest_origin_miles=nearest_miles,
            )
        )
    return result, warnings


def coverage(req: GeospatialRequest) -> tuple[list[CoverageRow], float]:
    """Demand weight within the service radius of each origin and of the network as a whole."""
    if not req.origins or not req.destinations:
        return [], 0.0
    d = req.circuity_factor * haversine_matrix(
        np.array([o.latitude for o in req.origins]),
        np.array([o.longitude for o in req.origins]),
        np.array([x.latitude for x in req.destinations]),
        np.array([x.longitude for x in req.destinations]),
    )
    w = np.array([x.weight for x in req.destinations])
    total = float(w.sum()) or 1.0
    within = d <= req.service_radius_miles
    rows = [
        CoverageRow(
            origin_code=o.code,
            covered_weight=round(float(w[within[i]].sum()), 3),
            covered_pct=round(100 * float(w[within[i]].sum()) / total, 2),
            covered_codes=[req.destinations[j].code for j in np.flatnonzero(within[i])],
        )
        for i, o in enumerate(req.origins)
    ]
    network = within.any(axis=0)
    return rows, round(100 * float(w[network].sum()) / total, 2)
