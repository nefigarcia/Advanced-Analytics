# Kingspan Supply Chain Intelligence

Decision support for the Kingspan Roofing + Waterproofing North America distribution network. It covers warehouse network optimization, warehouse operations simulation, demand forecasting and scenario comparison.

> **Data notice:** the bundled network, costs and demand are **synthetic**. Real U.S. metro locations are used, but the sites, costs and volumes are invented. The data is labelled `Synthetic` throughout the UI. Every result is real solver, simulation or forecast output computed on that data.

| Module | What it does |
|---|---|
| Overview | Demand, capacity coverage and current-network economics from persisted runs |
| Network Explorer | MapLibre map of plants, DCs, candidates, demand regions and optimized lanes; centre-of-gravity and coverage analysis |
| Optimization Studio | OR-Tools (SCIP) capacitated facility-location MILP; solver status, gap, costs, site decisions, allocations, CSV export |
| Simulation Lab | SimPy DC model (docks, forklifts with breakdowns, picking, dispatch); replications with confidence intervals |
| Demand Forecasting | Holt-Winters and seasonal-naive forecasts with rolling-origin validation, intervals and growth scenarios; feeds optimization |
| Scenario Comparison | Six example scenarios; cost composition, KPIs, savings, payback, NPV, ROI vs baseline |
| Data Management | Master data, effective-dated cost and capacity edits, demand history, SAP Datasphere sources |
| Settings | Database, compute and SAP status (no secrets) |

## Architecture

Three independently deployed parts: **Next.js** (Vercel, no Docker) ↔ **Prisma Postgres** (managed) and **Python FastAPI compute** (Docker, stateless). The browser talks only to Next.js; Next.js calls the compute service server-side with an API key and persists everything through Prisma. See [docs/architecture.md](docs/architecture.md).

## Quick start

```bash
cp .env.example .env            # add Prisma Postgres URLs and a COMPUTE_API_KEY

# terminal 1 — compute service (the only Docker component)
docker compose up --build       # http://localhost:8000/docs

# terminal 2 — web app
npm install
npm run db:preflight            # read-only safety check
npm run db:migrate:deploy       # never use migrate dev/reset on a shared database
npm run db:seed                 # additive synthetic data
npm run dev                     # http://localhost:3000
```

## Tests

```bash
npm run typecheck && npm test && npm run build
cd backend && python -m pytest          # or: docker build --target test ./backend
```

Database and end-to-end tests run when `TEST_DATABASE_URL` (and `TEST_COMPUTE_URL`) point to a **non-production** database.

## Documentation

- [Architecture](docs/architecture.md): components, run lifecycle, reproducibility, data model
- [Mathematical model](docs/mathematical-model.md): MILP formulation and validation
- [Simulation & forecasting models](docs/simulation-model.md)
- [Deployment](docs/deployment.md): local setup, database safety, Vercel and container hosting
- [SAP Datasphere integration](docs/sap-integration.md)
