import "server-only";
import { AppError } from "../api";
import { compute, computeTimeoutMs } from "../compute-client";
import type { Prisma } from "../generated/prisma/client";
import { prisma } from "../prisma";
import type { SimulationRunInput } from "../validations/compute";
import { errorMessage, remainingMs, timeoutAt } from "./runs";

export async function createSimulationRun(input: SimulationRunInput, scenarioId: string | null) {
  if (scenarioId) {
    const s = await prisma.scenario.findUnique({ where: { id: scenarioId }, select: { id: true } });
    if (!s) throw new AppError("Scenario not found", 404);
  }
  let facilityId: string | null = null;
  if (input.facilityCode) {
    const f = await prisma.facility.findUnique({ where: { code: input.facilityCode }, select: { id: true } });
    if (!f) throw new AppError(`Facility ${input.facilityCode} not found`, 404);
    facilityId = f.id;
  }
  // Rough cost model of a replication to size the deadline; capped by the function budget.
  const p = input.parameters;
  const eventsPerRep = p.horizon_days * (p.inbound_trucks_per_day + p.orders_per_day) * 12;
  const estSeconds = 30 + (input.replications * eventsPerRep) / 40_000;
  return prisma.simulationRun.create({
    data: {
      scenarioId,
      facilityId,
      facilityCode: input.facilityCode ?? null,
      name: input.name ?? null,
      status: "QUEUED",
      parameters: input.parameters as unknown as Prisma.InputJsonValue,
      replications: input.replications,
      baseSeed: input.baseSeed,
      confidenceLevel: input.confidenceLevel,
      timeoutAt: timeoutAt(Math.max(60, estSeconds * 3)),
    },
  });
}

export async function executeSimulationRun(runId: string): Promise<void> {
  const claimed = await prisma.simulationRun.updateMany({
    where: { id: runId, status: "QUEUED" },
    data: { status: "RUNNING", startedAt: new Date() },
  });
  if (claimed.count === 0) return;
  const run = await prisma.simulationRun.findUniqueOrThrow({ where: { id: runId } });
  try {
    const res = await compute.simulate(
      {
        request_id: run.id,
        parameters: run.parameters,
        replications: run.replications,
        base_seed: run.baseSeed,
        confidence_level: run.confidenceLevel,
        include_time_series: true,
      },
      Math.min(computeTimeoutMs(), remainingMs(run.timeoutAt)),
    );
    await prisma.$transaction(async (tx) => {
      const done = await tx.simulationRun.updateMany({
        where: { id: runId, status: "RUNNING" },
        data: {
          status: "SUCCEEDED",
          completedAt: new Date(),
          summary: {
            metrics: res.summary,
            units: res.metric_units,
            bottleneck: res.bottleneck,
            confidenceLevel: res.confidence_level,
          } as unknown as Prisma.InputJsonValue,
          timeSeries: res.time_series as unknown as Prisma.InputJsonValue,
          warnings: res.warnings,
          computeVersion: res.meta.compute_version,
          runtimeMs: res.meta.runtime_ms,
        },
      });
      if (done.count === 0) throw new Error("Run is no longer RUNNING; result discarded");
      await tx.simulationResult.createMany({
        data: res.replications.map((r) => ({
          runId,
          replication: r.replication,
          seed: r.seed,
          metrics: r.metrics as Prisma.InputJsonValue,
        })),
      });
    });
  } catch (err) {
    await prisma.simulationRun.updateMany({
      where: { id: runId, status: "RUNNING" },
      data: { status: "FAILED", completedAt: new Date(), errorMessage: errorMessage(err) },
    });
  }
}
