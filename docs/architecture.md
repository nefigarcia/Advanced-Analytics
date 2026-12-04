# Architecture

Kingspan Supply Chain Intelligence is three independently deployed components. Nothing else is required to run it.

| Component | Technology | Runs | Responsibility |
|---|---|---|---|
| Web application | Next.js 16 (App Router), TypeScript, Tailwind 4, shadcn/ui, TanStack Query, Recharts, MapLibre GL | `npm run dev` locally · Vercel in production | UI, API routes, validation, orchestration, **all persistence** (Prisma) |
| Database | Prisma Postgres (managed), Prisma ORM 7 | Managed cloud service | Master data, scenarios, run history and results |
| Compute service | Python 3.12, FastAPI, OR-Tools, SimPy, statsmodels, NumPy/SciPy | Docker (`docker compose up`) locally · any container host in production | Optimization, simulation, forecasting, geospatial maths — **stateless** |

```text
Browser ──► Next.js (localhost:3000 / Vercel)
              ├─ Prisma Client ──────────────► Prisma Postgres (managed)
              └─ server-side fetch + X-API-Key ► FastAPI compute (Docker :8000)
                                                   ├─ OR-Tools (SCIP) MILP
                                                   ├─ SimPy discrete-event simulation
                                                   ├─ statsmodels forecasting
                                                   └─ NumPy geospatial
```

## Rules the code enforces

- **The browser only calls Next.js `/api/*` routes.** `lib/compute-client.ts` and `lib/prisma.ts` import `server-only`, so a client bundle that imported them would fail to build. The compute API key and database URLs never reach the browser; `/api/health` reports only whether they are configured.
- **The compute service has no database access.** It receives a complete, validated payload and returns results. It has no ORM, no credentials and no job state, so any number of replicas can run behind a load balancer and a restart loses nothing durable.
- **All persistence goes through Prisma in Next.js**, including results produced by the compute service.
- **Contracts are typed on both sides.** Pydantic models in `backend/app/schemas/` define the wire format (snake_case, units in field names and descriptions). `lib/validations/compute.ts` mirrors them with zod and validates every compute response before it is written to the database. Validation failures from FastAPI (HTTP 422) are surfaced to the user with field paths.

## Run lifecycle (asynchronous jobs)

Optimization, simulation and forecasting all follow the same pattern. Job state lives in Postgres, never in process memory:

1. `POST /api/scenarios/:id/run-optimization` validates the scenario, loads master data, builds the compute payload (`lib/services/optimization-payload.ts`, a pure function) and stores it as an **immutable input snapshot** with a SHA-256 `inputHash` on a `QUEUED` run with a `timeoutAt` deadline. It responds **202** immediately.
2. Inside the same invocation, `after()` claims the run (`QUEUED → RUNNING`, an atomic conditional update, so a run can only be executed once), calls FastAPI with the stored snapshot, and persists the results in a transaction that completes only if the run is still `RUNNING`.
3. The UI polls `GET /api/optimization-runs/:id` while the run is active.
4. If the worker dies (function timeout, deploy, compute restart), the run stays `RUNNING` until any reader calls `expireStaleRuns()`, which marks runs past `timeoutAt` as `TIMED_OUT`. A failed compute call marks the run `FAILED` with a readable message.

Route handlers that execute jobs declare `maxDuration = 300`; run deadlines are capped at 290 s (`lib/services/runs.ts`). Typical runtimes on the synthetic network are under 1 s (optimization), 0.4 s (simulation, 8 replications) and about 20 s (forecast of 185 series).

**When jobs outgrow one function invocation** (for example tens of thousands of SKU × customer series), keep the same database state machine and move execution out of `after()`. Options: a queue such as Vercel Queues or Cloud Tasks calling an internal execute endpoint, or a compute-side worker that posts results back to a signed Next.js callback. The run table, polling and UI do not change.

## Reproducibility

- Each optimization run stores the exact payload sent to the solver (`inputSnapshot`), the resolved scenario parameters and demand basis (`parameterSnapshot`), and the compute version. Editing facility costs later never alters past results.
- Facility cost and capacity edits create new effective-dated rows instead of overwriting.
- Allocations store denormalised codes, so they survive master-data deletion (foreign keys are set to null, not cascaded).
- Simulations store every replication seed, and forecasts use per-series seeds derived from a CRC32 of the series key. Parallel and serial execution produce identical results (`test_parallel_matches_serial`).

## Repository layout

```text
app/                    Next.js pages (8 modules) and /api route handlers
components/             UI: shell, map, charts, forms, results; components/ui = shadcn primitives
lib/
  prisma.ts             lazy Prisma Client singleton (server-only)
  db-client.ts          client factory: @prisma/adapter-pg, or accelerateUrl for prisma+postgres://
  compute-client.ts     typed FastAPI client (server-only)
  validations/          zod: compute contracts, scenario parameters
  services/             payload builder, run services, comparison/ROI, master data
  sap/                  SAP Datasphere client + mapping/validation
prisma/                 schema.prisma, migrations/, seed.ts, synthetic-data.ts
scripts/                db-preflight.ts, new-migration.ts
tests/                  vitest unit tests + tests/integration (DB / end-to-end)
backend/                FastAPI service, Dockerfile, pytest suite
docs/                   this documentation
```

## Data model (Prisma)

Master data: `FacilityType`, `Facility`, `Product`, `CustomerLocation`, `Demand` (monthly, tons), `FacilityProduct` (product compatibility), `TransportationLane` (restrictions and overrides), `FreightRate` (default tariffs or lane-specific, effective-dated), `FacilityCost` and `FacilityCapacity` (effective-dated), `Inventory`.

Analysis: `Scenario` plus `ScenarioParameter` (one typed JSON value per key, validated by `lib/validations/scenario.ts`), `OptimizationRun` plus `OptimizationAllocation`, `SimulationRun` plus `SimulationResult` (one per replication), `ForecastRun` plus `ForecastResult`.

Integration: `DataSourceConfiguration` (no secrets; credentials stay in environment variables).

Every master record carries `provenance` (`SYNTHETIC`, `SAP_DATASPHERE`, `MANUAL`, `IMPORT`). The UI labels synthetic data everywhere it appears.

## Units

Quantities are short tons (per year in optimization, per month in demand and forecasting). Distances are statute miles: great-circle × circuity factor (default 1.17) unless a lane override is set. Money is USD; annual unless labelled one-time (capex, closing cost). Simulation times are in minutes internally, and each metric declares its unit in `metric_units`.
