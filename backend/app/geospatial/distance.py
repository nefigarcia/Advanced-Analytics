"""Vectorised great-circle distances.

Road distance is approximated as great-circle distance x circuity factor
(~1.15-1.20 for U.S. interstate freight). Measured lane distances, when
available, override this through lane rules.
"""

from __future__ import annotations

import numpy as np

EARTH_RADIUS_MILES = 3958.7613


def haversine_matrix(
    lat1: np.ndarray, lon1: np.ndarray, lat2: np.ndarray, lon2: np.ndarray
) -> np.ndarray:
    """Great-circle miles between every point in set 1 (rows) and set 2 (cols)."""
    p1 = np.radians(np.asarray(lat1, dtype=float))[:, None]
    l1 = np.radians(np.asarray(lon1, dtype=float))[:, None]
    p2 = np.radians(np.asarray(lat2, dtype=float))[None, :]
    l2 = np.radians(np.asarray(lon2, dtype=float))[None, :]
    a = np.sin((p2 - p1) / 2) ** 2 + np.cos(p1) * np.cos(p2) * np.sin((l2 - l1) / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))


def road_miles_matrix(origins, destinations, circuity_factor: float) -> np.ndarray:
    """Road-mile estimate for objects exposing .latitude / .longitude."""
    if not origins or not destinations:
        return np.zeros((len(origins), len(destinations)))
    return circuity_factor * haversine_matrix(
        np.array([o.latitude for o in origins]),
        np.array([o.longitude for o in origins]),
        np.array([d.latitude for d in destinations]),
        np.array([d.longitude for d in destinations]),
    )


def transit_days(road_miles: float, miles_per_day: float) -> float:
    """Truck transit days: driving time at a daily mileage plus a half-day for load/unload."""
    return round(road_miles / miles_per_day + 0.5, 3)
