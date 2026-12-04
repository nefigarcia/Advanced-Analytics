/**
 * Database-backed integration tests. Run against a NON-production database:
 *
 *   TEST_DATABASE_URL=postgres://… [TEST_COMPUTE_URL=http://localhost:8000] npm test
 *
 * Skipped when TEST_DATABASE_URL is not set. The database must have migrations
 * applied and be seeded (`npm run db:seed`). Each test only creates records
 * with a unique prefix and deletes exactly those records afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.TEST_DATABASE_URL;
const computeUrl = process.env.TEST_COMPUTE_URL;
const prefix = `vitest-${Date.now()}`;

describe.skipIf(!url)("scenario persistence (Prisma)", () => {
  let svc: typeof import("@/lib/services/scenario-service");
  let opt: typeof import("@/lib/services/optimization-service");
  let prisma: typeof import("@/lib/prisma").prisma;
  const created: string[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    if (computeUrl) process.env.PYTHON_API_URL = computeUrl;
    svc = await import("@/lib/services/scenario-service");
    opt = await import("@/lib/services/optimization-service");
    prisma = (await import("@/lib/prisma")).prisma;
  });

  afterAll(async () => {
    if (created.length) await prisma.scenario.deleteMany({ where: { id: { in: created } } }); // cascades its params/runs only
    await prisma.$disconnect();
  });

  it("creates, reads, updates and archives a scenario with typed parameters", async () => {
    const s = await svc.createScenario({
      name: `${prefix} growth`,
      type: "DEMAND_GROWTH",
      parameters: { demandGrowthPct: 7, candidateCodes: [] },
    });
    created.push(s.id);
    const read = await svc.getScenario(s.id);
    expect(read.parameters.demandGrowthPct).toBe(7);
    expect(read.parameters.candidateCodes).toEqual([]);
    expect(read.parameters.freightMultiplier).toBe(1); // default filled in

    await svc.updateScenario(s.id, { parameters: { freightMultiplier: 1.2 }, status: "ARCHIVED" });
    const after = await svc.getScenario(s.id);
    expect(after.parameters.freightMultiplier).toBe(1.2);
    expect(after.parameters.demandGrowthPct).toBe(7);
    expect(after.status).toBe("ARCHIVED");
    const rows = await prisma.scenarioParameter.findMany({ where: { scenarioId: s.id } });
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length); // one row per key
  });

  it("copies parameters from another scenario", async () => {
    const src = await svc.createScenario({ name: `${prefix} src`, type: "CUSTOM", parameters: { maxNewWarehouses: 2 } });
    created.push(src.id);
    const copy = await svc.createScenario({ name: `${prefix} copy`, type: "CUSTOM", parameters: { demandGrowthPct: 3 }, copyFromScenarioId: src.id });
    created.push(copy.id);
    const read = await svc.getScenario(copy.id);
    expect(read.parameters.maxNewWarehouses).toBe(2);
    expect(read.parameters.demandGrowthPct).toBe(3);
  });

  it("snapshots inputs on run creation", async () => {
    const s = await svc.createScenario({ name: `${prefix} run`, type: "BASELINE", parameters: { candidateCodes: [] } });
    created.push(s.id);
    const run = await opt.createOptimizationRun(s.id);
    expect(run.status).toBe("QUEUED");
    expect(run.inputHash).toMatch(/^[0-9a-f]{64}$/);
    const snap = run.inputSnapshot as { warehouses: { status: string; force_closed: boolean }[]; customers: unknown[] };
    expect(snap.customers.length).toBeGreaterThan(0);
    expect(snap.warehouses.filter((w) => w.status === "CANDIDATE").every((w) => w.force_closed)).toBe(true);
  });

  it.skipIf(!computeUrl)("end-to-end: Next.js service → FastAPI OR-Tools → persisted allocations", async () => {
    const base = await svc.createScenario({ name: `${prefix} e2e base`, type: "BASELINE", parameters: { candidateCodes: [] } });
    const exp = await svc.createScenario({ name: `${prefix} e2e exp`, type: "OPTIMIZED_EXPANSION", parameters: { candidateCodes: null, maxNewWarehouses: 3 } });
    created.push(base.id, exp.id);
    const results = [];
    for (const s of [base, exp]) {
      const run = await opt.createOptimizationRun(s.id);
      await opt.executeOptimizationRun(run.id);
      const done = await prisma.optimizationRun.findUniqueOrThrow({ where: { id: run.id }, include: { allocations: true } });
      expect(done.status, done.errorMessage ?? "").toBe("SUCCEEDED");
      expect(["OPTIMAL", "FEASIBLE"]).toContain(done.solverStatus);
      expect(done.allocations.length).toBeGreaterThan(0);
      const served = done.allocations.filter((a) => a.legType === "OUTBOUND").reduce((t, a) => t + a.quantityTons, 0);
      const kpis = done.kpis as { served_tons: number };
      expect(served).toBeCloseTo(kpis.served_tons, 0);
      results.push(done);
    }
    // more freedom can never cost more (same demand basis)
    expect(results[1].objectiveValueUsd!).toBeLessThanOrEqual(results[0].objectiveValueUsd! + 1);
    const cmp = await svc.compare([base.id, exp.id], base.id);
    expect(cmp.rows[1].vsBaseline?.comparable).toBe(true);
  });
});
