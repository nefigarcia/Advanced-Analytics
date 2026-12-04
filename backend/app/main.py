"""FastAPI entry point: `uvicorn app.main:app --host 0.0.0.0 --port 8000`."""

from __future__ import annotations

import logging

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app import __version__
from app.api.routes import compute, public
from app.core.config import get_settings

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("compute")

app = FastAPI(
    title="Kingspan Supply Chain Intelligence — Compute API",
    version=__version__,
    description=(
        "Stateless computational service: OR-Tools network optimization, SimPy warehouse simulation, "
        "statistical demand forecasting and geospatial analysis. Called server-to-server by the Next.js "
        "application with an X-API-Key header. Holds no database credentials."
    ),
)

settings = get_settings()
if settings.cors_origins:
    app.add_middleware(
        CORSMiddleware, allow_origins=settings.cors_origins, allow_methods=["GET", "POST"], allow_headers=["*"]
    )

if settings.auth_mode != "api-key":
    log.warning("Compute API auth mode is '%s' — set a strong COMPUTE_API_KEY before exposing this service.",
                settings.auth_mode)


@app.exception_handler(ValueError)
async def value_error_handler(_: Request, exc: ValueError) -> JSONResponse:
    return JSONResponse(status_code=422, content={"detail": str(exc), "type": "value_error"})


@app.exception_handler(Exception)
async def unhandled(_: Request, exc: Exception) -> JSONResponse:
    log.exception("Unhandled compute error")
    return JSONResponse(status_code=500, content={"detail": f"{exc.__class__.__name__}: {exc}", "type": "internal"})


app.include_router(public)
app.include_router(compute)
