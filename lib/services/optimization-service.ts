import "server-only";
import { createHash } from "node:crypto";
import { AppError } from "../api";
import { compute, computeTimeoutMs } from "../compute-client";
import type { Prisma } from "../generated/prisma/client";
import { prisma } from "../prisma";
import type { OptimizationRequest, OptimizationResponse } from "../validations/compute";
import { rowsToParameters } from "../validations/scenario";
import { loadDemandBasis, loadMasterData } from "./master-data";
import { buildOptimizationPayload, stableStringify } from "./optimization-payload";
import { errorMessage, remainingMs, timeoutAt } from "./runs";

/**
 * Step 1 (synchronous, inside the request): validate the scenario, assemble
 * the payload from current master data and persist it as an immutable input
 * snapshot on a QUEUED run.
 */
export async function createOptimizationRun(scenarioId: string) {
  const scenario = await prisma.scenario.findUnique({ where: { id: scenarioId }, include: { parameters: true } });
  if (!scenario) throw new AppError("Scenario not found", 404);
  if (scenario.status === "ARCHIVED") throw new AppError("Archived scenarios cannot be run", 409);

  const { parameters, issues } = rowsToParameters(scenario.parameters);
  const [master, demand] = await Promise.all([loadMasterData(), loadDemandBasis(parameters).catch((e) => {
    throw new AppError(errorMessage(e), 422);
  })]);
  const { payload, warnings } = buildOptimizationPayload(master, demand.matrix, parameters);
  if (!payload.customers.length || !payload.warehouses.length || !payload.plants.length) {
    throw new AppError("Scenario cannot be optimized", 422, { warnings: [...demand.warnings, ...warnings] });
  }

  const inputHash = createHash("sha256").update(stableStringify(payload)).digest("hex");
  return prisma.optimizationRun.create({
    data: {
      scenarioId,
      status: "QUEUED",
      inputSnapshot: payload as unknown as Prisma.InputJsonValue,
      parameterSnapshot: {
        parameters,
        demandBasis: {
          description: demand.description,
          periodFrom: demand.periodFrom,
          periodTo: demand.periodTo,
        },
        scenarioName: scenario.name,
        scenarioType: scenario.type,
      } as unknown as Prisma.InputJsonValue,
      inputHash,
      warnings: [...issues, ...demand.warnings, ...warnings],
      // solver limit + payload/persistence headroom, capped by the function budget
      timeoutAt: timeoutAt(parameters.solverTimeLimitSeconds + 60),
    },
  });
}

/**
 * Step 2 (after the response, via `after()`): claim the run, call the compute
 * service with the stored snapshot, persist results. Idempotent: only a
 * QUEUED run can be claimed.
 */
export async function executeOptimizationRun(runId: string): Promise<void> {
  const claimed = await prisma.optimizationRun.updateMany({
    where: { id: runId, status: "QUEUED" },
    data: { status: "RUNNING", startedAt: new Date() },
  });
  if (claimed.count === 0) return;
  const run = await prisma.optimizationRun.findUniqueOrThrow({ where: { id: runId } });
  try {
    const payload = { ...(run.inputSnapshot as unknown as OptimizationRequest), request_id: run.id };
    const res = await compute.optimize(payload, Math.min(computeTimeoutMs(), remainingMs(run.timeoutAt)));
    await persistOptimizationResult(run.id, (run.warnings as string[] | null) ?? [], res);
  } catch (err) {
    await prisma.optimizationRun.updateMany({
      where: { id: runId, status: "RUNNING" },
      data: { status: "FAILED", completedAt: new Date(), errorMessage: errorMessage(err) },
    });
  }
}

export async function persistOptimizationResult(runId: string, preWarnings: string[], res: OptimizationResponse) {
  const [facilities, customers, products] = await Promise.all([
    prisma.facility.findMany({ select: { id: true, code: true } }),
    prisma.customerLocation.findMany({ select: { id: true, code: true } }),
    prisma.product.findMany({ select: { id: true, sku: true } }),
  ]);
  const fid = new Map(facilities.map((f) => [f.code, f.id]));
  const cid = new Map(customers.map((c) => [c.code, c.id]));
  const pid = new Map(products.map((p) => [p.sku, p.id]));

  await prisma.$transaction(async (tx) => {
    // Guard: only a still-RUNNING run may complete (a TIMED_OUT run stays timed out).
    const done = await tx.optimizationRun.updateMany({
      where: { id: runId, status: "RUNNING" },
      data: {
        status: "SUCCEEDED",
        completedAt: new Date(),
        solverStatus: res.solver_status,
        solverName: res.solver_name,
        isOptimal: res.is_optimal,
        objectiveValueUsd: res.objective_value_usd,
        bestBoundUsd: res.best_bound_usd,
        relativeGap: res.relative_gap,
        solveTimeMs: res.solve_time_ms,
        totalAnnualCostUsd: res.cost_breakdown?.total_usd ?? null,
        costBreakdown: (res.cost_breakdown ?? undefined) as Prisma.InputJsonValue | undefined,
        kpis: res.kpis ? ({ ...res.kpis, model_stats: res.model_stats } as Prisma.InputJsonValue) : undefined,
        facilityResults: res.facilities as unknown as Prisma.InputJsonValue,
        unmetDemand: res.unmet_demand as unknown as Prisma.InputJsonValue,
        warnings: [...preWarnings, ...res.warnings],
        computeVersion: res.meta.compute_version,
      },
    });
    if (done.count === 0) throw new Error("Run is no longer RUNNING; result discarded");
    if (res.flows.length) {
      await tx.optimizationAllocation.createMany({
        data: res.flows.map((f) => ({
          runId,
          legType: f.leg,
          originFacilityId: fid.get(f.origin_code) ?? null,
          originCode: f.origin_code,
          destinationCode: f.destination_code,
          destinationCustomerId: f.leg === "OUTBOUND" ? (cid.get(f.destination_code) ?? null) : null,
          productId: pid.get(f.sku) ?? null,
          productSku: f.sku,
          quantityTons: f.tons,
          distanceMiles: f.distance_miles,
          transitDays: f.transit_days,
          transportCostUsd: f.transport_cost_usd,
        })),
      });
    }
  }, { timeout: 60_000 });
}
