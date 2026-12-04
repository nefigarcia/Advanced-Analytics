# Kingspan Supply Chain Intelligence — stateless Python compute service.
# Portable image: runs on any OCI host (Cloud Run, ECS/Fargate, Azure Container
# Apps, Fly.io, Render, Kubernetes). Listens on 0.0.0.0:${PORT:-8000}.

FROM python:3.12-slim AS base

# Single-threaded BLAS: the models use tiny matrices, where OpenBLAS thread
# start-up dominated runtime (~6x slower per Holt-Winters fit). Parallelism
# comes from processes instead (uvicorn workers, forecast process pool).
ENV OPENBLAS_NUM_THREADS=1 \
    OMP_NUM_THREADS=1 \
    MKL_NUM_THREADS=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /srv

COPY requirements.txt .
RUN pip install -r requirements.txt

# ---- test stage: `docker build --target test ./backend` runs the pytest suite
FROM base AS test
COPY requirements-dev.txt .
RUN pip install -r requirements-dev.txt
COPY pyproject.toml .
COPY app ./app
COPY tests ./tests
RUN python -m pytest -q -p no:warnings

# ---- runtime stage (default)
FROM base AS runtime
RUN useradd --create-home --uid 10001 compute
COPY app ./app
USER compute

ENV PORT=8000 \
    WEB_CONCURRENCY=2

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import os,urllib.request; urllib.request.urlopen(f'http://127.0.0.1:{os.environ.get(\"PORT\",\"8000\")}/health', timeout=4)"

# Shell form so $PORT / $WEB_CONCURRENCY from the hosting platform are honoured.
CMD exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT}" --workers "${WEB_CONCURRENCY}" --proxy-headers --timeout-keep-alive 75
