# Local development and deployment

## Prerequisites

Node.js ≥ 20.19, npm, Docker. You do **not** need a local PostgreSQL install or a database container.

## Local development (two processes)

```bash
cp .env.example .env        # then fill in DATABASE_URL / DIRECT_URL and a COMPUTE_API_KEY
```

Generate a key with, for example, `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Docker Compose reads `COMPUTE_API_KEY` from the same `.env` and refuses to start without it.

**Terminal 1: compute service (only this runs in Docker)**

```bash
docker compose up --build          # http://localhost:8000/health · OpenAPI: http://localhost:8000/docs
```

**Terminal 2: Next.js**

```bash
npm install                        # also runs `prisma generate`
npm run db:preflight               # read-only check of the target database
npm run db:migrate:deploy          # applies pending migrations (refuses on conflicts)
npm run db:seed                    # adds synthetic data; never updates or deletes
npm run dev                        # http://localhost:3000
```

Next, open **Optimization Studio** or **Scenario Comparison** and run the example scenarios.

### Database connection (Prisma ORM 7)

| Variable | Used by | Value |
|---|---|---|
| `DATABASE_URL` | runtime Prisma Client (`lib/db-client.ts`) | Prisma Postgres direct TCP URL `postgres://…@db.prisma.io:5432/…?sslmode=require` (via `@prisma/adapter-pg`), **or** an Accelerate URL `prisma+postgres://…` (detected and passed as `accelerateUrl`) |
| `DIRECT_URL` | Prisma CLI (`prisma.config.ts`): migrate, studio, seed, preflight | direct `postgres://` URL. Falls back to `DATABASE_URL`. |
| `DATABASE_POOL_MAX` | pg pool size per server instance | 5 by default; keep it small on serverless. Use `1` with the single-connection `prisma dev` local server. |

### Safety rules for a shared database

- Use **only** `npm run db:migrate:deploy`. It runs `scripts/db-preflight.ts --require-safe` first, which refuses when a pending migration would create a table or enum that already exists, when a migration failed, or when the database is non-empty but not managed by Prisma Migrate.
- **Never** run `prisma migrate dev`, `prisma migrate reset` or `prisma db push --force-reset` against the managed database. `migrate dev` may offer to reset a drifted database.
- To change the schema, edit `prisma/schema.prisma`, then run `npm run db:migrate:new -- <name>`. It diffs the live database read-only and writes a migration file. It refuses `DROP`/`TRUNCATE`/`DELETE` statements unless you pass `--allow-destructive`. Review the SQL, commit it, then deploy.
- The seed creates only missing synthetic records, keyed by natural codes, and refuses `NODE_ENV=production` unless `SEED_ALLOW_PRODUCTION=true`.
- Integration tests (`TEST_DATABASE_URL=… npm test`) create records with a unique prefix and delete only those. Point them at a non-production database.

## Tests

```bash
npm run typecheck && npm test && npm run build      # TypeScript, vitest, production build
cd backend && python -m pytest                      # or: docker build --target test ./backend
TEST_DATABASE_URL=postgres://… TEST_COMPUTE_URL=http://localhost:8000 npm test   # DB + end-to-end
```

## Production

### 1. Compute service: any container host

The image (`backend/Dockerfile`, target `runtime`) is portable:

- It listens on `0.0.0.0:$PORT` (default 8000) and runs as a non-root user.
- It has a `HEALTHCHECK` on `/health`.
- `WEB_CONCURRENCY` sets uvicorn workers (default 2).
- It holds no state and no database credentials, so it scales horizontally.

```bash
docker build --target runtime -t <registry>/kingspan-sc-compute:<tag> ./backend
docker push <registry>/kingspan-sc-compute:<tag>
```

Suitable hosts include Google Cloud Run, AWS App Runner or ECS Fargate, Azure Container Apps, Fly.io and Render.

| Environment variable | Purpose |
|---|---|
| `COMPUTE_API_KEY` | **required**; a long random secret shared with Vercel |
| `PORT`, `WEB_CONCURRENCY` | per platform conventions |
| `MAX_SOLVER_SECONDS`, `MAX_SIMULATION_REPLICATIONS` | request guards |
| `FORECAST_WORKERS` | forecast process pool size (`1` = serial) |
| `CORS_ORIGINS` | leave empty: browsers never call this service |

Size instances with at least 2 vCPU and 2 GB RAM. Set the platform request timeout ≥ 300 s.

**Secure the service-to-service link.** Serve it over HTTPS only and require `X-API-Key` (compared in constant time). Where the platform supports it, also restrict ingress, for example with Cloud Run IAM or a private network, Vercel Secure Compute, or an IP allowlist. Rotate the key by deploying a new value to both sides.

### 2. Next.js on Vercel

1. Import the repository; the framework preset is Next.js. The build command `npm run vercel-build` runs `prisma generate && next build`. The build needs no database access.
2. Add these Environment Variables (Production and Preview):
   - `DATABASE_URL`, `DIRECT_URL` (Prisma Postgres)
   - `PYTHON_API_URL`: the **public HTTPS URL of the deployed compute service**, never `localhost`. Vercel cannot reach a container on your machine; the Settings page warns if this is misconfigured.
   - `COMPUTE_API_KEY`: same value as the compute service
   - `COMPUTE_TIMEOUT_SECONDS=240`
   - `DATABASE_POOL_MAX=5`
   - optional `SAP_DATASPHERE_*`
3. Apply migrations from CI or a trusted machine: `npm run db:migrate:deploy` with production `DIRECT_URL`.
4. Job routes set `maxDuration = 300`. Your Vercel plan must allow 300-second functions.

### 3. Before loading real Kingspan data

- Put authentication in front of the app, for example Vercel SSO/Password Protection or an identity provider via Next.js middleware/proxy (`proxy.ts`). There is no in-app authentication yet.
- Use separate databases for preview and production.
- Load real data with `provenance` other than `SYNTHETIC`. The UI labels provenance on every master record.
