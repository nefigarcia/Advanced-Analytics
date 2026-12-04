import "server-only";
import { AppError } from "../api";
import type { Prisma } from "../generated/prisma/client";
import { prisma } from "../prisma";
import type { CostBreakdown, OptimizationKpis } from "../validations/compute";
import {
  parametersToRows,
  rowsToParameters,
  type ScenarioCreate,
  type ScenarioParameters,
} from "../validations/scenario";
import { compareScenarios, type ComparableRun } from "./comparison";

type Db = Prisma.TransactionClient | typeof prisma;

async function upsertParameters(db: Db, scenarioId: string, params: Partial<ScenarioParameters>) {
  for (const { key, value } of parametersToRows(params)) {
    await db.scenarioParameter.upsert({
      where: { scenarioId_key: { scenarioId, key } },
      create: { scenarioId, key, value: value as Prisma.InputJsonValue },
      update: { value: value as Prisma.InputJsonValue },
    });
  }
}

export async function listScenarios(includeArchived = false) {
  const scenarios = await prisma.scenario.findMany({
    where: includeArchived ? {} : { status: { not: "ARCHIVED" } },
    include: {
      parameters: true,
      optimizationRuns: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          id: true, status: true, solverStatus: true, totalAnnualCostUsd: true, createdAt: true,
          completedAt: true, isOptimal: true, kpis: true,
        },
      },
      _count: { select: { optimizationRuns: true, simulationRuns: true } },
    },
    orderBy: [{ isExample: "desc" }, { createdAt: "asc" }],
  });
  return scenarios.map(({ parameters, ...s }) => ({ ...s, ...rowsToParameters(parameters) }));
}

export async function getScenario(id: string) {
  const s = await prisma.scenario.findUnique({
    where: { id },
    include: {
      parameters: true,
      optimizationRuns: {
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true, status: true, solverStatus: true, isOptimal: true, totalAnnualCostUsd: true,
          relativeGap: true, solveTimeMs: true, createdAt: true, completedAt: true, errorMessage: true, inputHash: true,
        },
      },
    },
  });
  if (!s) throw new AppError("Scenario not found", 404);
  const { parameters, ...rest } = s;
  return { ...rest, ...rowsToParameters(parameters) };
}

export async function createScenario(input: ScenarioCreate) {
  return prisma.$transaction(async (tx) => {
    let base: Partial<ScenarioParameters> = {};
    if (input.copyFromScenarioId) {
      const src = await tx.scenario.findUnique({ where: { id: input.copyFromScenarioId }, include: { parameters: true } });
      if (!src) throw new AppError("Source scenario not found", 404);
      base = rowsToParameters(src.parameters).parameters;
    }
    const scenario = await tx.scenario.create({
      data: { name: input.name, description: input.description ?? null, type: input.type, status: "READY" },
    });
    await upsertParameters(tx, scenario.id, { ...base, ...input.parameters });
    return scenario;
  });
}

export async function updateScenario(
  id: string,
  input: { name?: string; description?: string | null; type?: ScenarioCreate["type"]; status?: "DRAFT" | "READY" | "ARCHIVED"; parameters?: Partial<ScenarioParameters> },
) {
  return prisma.$transaction(async (tx) => {
    const exists = await tx.scenario.findUnique({ where: { id }, select: { id: true } });
    if (!exists) throw new AppError("Scenario not found", 404);
    const { parameters, ...fields } = input;
    const scenario = await tx.scenario.update({ where: { id }, data: fields });
    if (parameters) await upsertParameters(tx, id, parameters);
    return scenario;
  });
}

/** Latest successful run with a solution for each scenario, then compared. */
export async function compare(scenarioIds: string[], baselineScenarioId?: string) {
  const ids = baselineScenarioId && !scenarioIds.includes(baselineScenarioId)
    ? [baselineScenarioId, ...scenarioIds]
    : scenarioIds;
  const scenarios = await prisma.scenario.findMany({
    where: { id: { in: ids } },
    include: {
      parameters: true,
      optimizationRuns: {
        where: { status: "SUCCEEDED", solverStatus: { in: ["OPTIMAL", "FEASIBLE"] } },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });
  const byId = new Map(scenarios.map((s) => [s.id, s]));
  const runs: ComparableRun[] = ids
    .map((id) => byId.get(id))
    .filter((s): s is NonNullable<typeof s> => !!s)
    .map((s) => {
      const p = rowsToParameters(s.parameters).parameters;
      const run = s.optimizationRuns[0];
      const snap = run?.parameterSnapshot as { demandBasis?: { description?: string } } | undefined;
      return {
        scenarioId: s.id,
        scenarioName: s.name,
        scenarioType: s.type,
        runId: run?.id ?? null,
        runCreatedAt: run?.createdAt.toISOString() ?? null,
        solverStatus: run?.solverStatus ?? null,
        isOptimal: run?.isOptimal ?? null,
        relativeGap: run?.relativeGap ?? null,
        costBreakdown: (run?.costBreakdown as CostBreakdown | null) ?? null,
        kpis: (run?.kpis as OptimizationKpis | null) ?? null,
        demandBasis: snap?.demandBasis?.description ?? null,
        discountRatePct: p.discountRatePct,
        analysisHorizonYears: p.analysisHorizonYears,
      };
    });
  const result = compareScenarios(runs, baselineScenarioId);
  return {
    ...result,
    runs: runs.map((r) => ({
      scenarioId: r.scenarioId, runId: r.runId, runCreatedAt: r.runCreatedAt, demandBasis: r.demandBasis,
      relativeGap: r.relativeGap,
    })),
  };
}
