from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field

Code = str  # stable natural key (facility code, customer code, product SKU)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class GeoPoint(StrictModel):
    code: Code = Field(min_length=1, max_length=64)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class ComputeMeta(StrictModel):
    """Attached to every compute response."""

    compute_version: str
    runtime_ms: int
    units: dict[str, str]
