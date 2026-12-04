"""Runtime configuration read from environment variables.

The service is stateless: no database credentials, no persistent job state.
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache

PLACEHOLDER_KEYS = {"", "replace-with-secure-value", "changeme"}


@dataclass(frozen=True)
class Settings:
    api_key: str
    auth_disabled: bool
    max_solver_seconds: int
    max_simulation_replications: int
    cors_origins: list[str]

    @property
    def auth_mode(self) -> str:
        if self.auth_disabled:
            return "disabled"
        if self.api_key in PLACEHOLDER_KEYS:
            return "placeholder-key"
        return "api-key"


@lru_cache
def get_settings() -> Settings:
    return Settings(
        api_key=os.getenv("COMPUTE_API_KEY", ""),
        auth_disabled=os.getenv("COMPUTE_AUTH_DISABLED", "false").lower() == "true",
        max_solver_seconds=int(os.getenv("MAX_SOLVER_SECONDS", "600")),
        max_simulation_replications=int(os.getenv("MAX_SIMULATION_REPLICATIONS", "200")),
        # The browser never calls this service; CORS stays closed unless configured.
        cors_origins=[o for o in os.getenv("CORS_ORIGINS", "").split(",") if o],
    )
