import "server-only";
import { createHash } from "node:crypto";
import { AppError } from "../api";
import { compute, computeTimeoutMs } from "../compute-client";
import type { Prisma } from "../generated/prisma/client";
import { prisma } from "../prisma";
import type { ForecastRunInput } from "../validations/compute";
import { buildSeries, type DemandRow, type ForecastLevel } from "./forecast-series";
import { stableStringify } from "./optimization-payload";
import { errorMessage, remainingMs, timeoutAt } from "./runs";

export async function loadDemandRows(): Promise<DemandRow[]> {
  const rows = await prisma.demand.findMany({
    select: {
      periodStart: true,
      quantityTons: true,
      customerLocation: { select: { code: true } },
      product: { select: { sku: true } },
    },
  });
  return rows.map((r) => ({
    customerCode: r.customerLocation.code,
    sku: r.product.sku,
    period: r.periodStart.toISOString().slice(0, 7),
    tons: r.quantityTons,
  }));
}

export async function createForecastRun(input: ForecastRunInput & { level: ForecastLevel }) {
  const series = buildSeries(await loadDemandRows(), input.level);
  if (!series.length) throw new AppError("No demand history to forecast", 422);
  const request = {
    series,
    horizon_months: input.horizonMonths,
    method: input.method,
    holdout_months: input.holdoutMonths,
    validation_folds: input.validationFolds,
    annual_growth_pct: input.annualGrowthPct,
    interval_level: input.intervalLevel,
    simulation_paths: 400,
    seed: 7,
  };
  const inputHash = createHash("sha256").update(stableStringify(request)).digest("hex");
  // Holt-Winters fits dominate: ~ (folds × candidates + 1) fits per series.
  const est = 20 + series.length * (input.method === "auto" ? 0.5 : 0.15);
  return prisma.forecastRun.create({
    data: {
      scenarioId: input.scenarioId ?? null,
      name: input.name ?? null,
      status: "QUEUED",
      horizonMonths: input.horizonMonths,
      method: input.method,
      annualGrowthPct: input.annualGrowthPct,
      intervalLevel: input.intervalLevel,
      holdoutMonths: input.holdoutMonths,
      parameters: {
        level: input.level,
        validationFolds: input.validationFolds,
        seriesCount: series.length,
        historyStart: series[0].start,
        historyMonths: series[0].values.length,
        request,
      } as unknown as Prisma.InputJsonValue,
      inputHash,
      timeoutAt: timeoutAt(Math.max(90, est * 3)),
    },
  });
}

function firstOfMonth(period: string): Date {
  return new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)) - 1, 1));
}

export async function executeForecastRun(runId: string): Promise<void> {
  const claimed = await prisma.forecastRun.updateMany({
    where: { id: runId, status: "QUEUED" },
    data: { status: "RUNNING", startedAt: new Date() },
  });
  if (claimed.count === 0) return;
  const run = await prisma.forecastRun.findUniqueOrThrow({ where: { id: runId } });
  try {
    const params = run.parameters as { request: Record<string, unknown> };
    const res = await compute.forecast(
      { ...params.request, request_id: run.id },
      Math.min(computeTimeoutMs(), remainingMs(run.timeoutAt)),
    );
    const [customers, products] = await Promise.all([
      prisma.customerLocation.findMany({ select: { id: true, code: true } }),
      prisma.product.findMany({ select: { id: true, sku: true } }),
    ]);
    const cid = new Map(customers.map((c) => [c.code, c.id]));
    const pid = new Map(products.map((p) => [p.sku, p.id]));
    const rows = res.series.flatMap((s) =>
      s.points.map((pt) => ({
        runId,
        customerLocationId: s.customer_code ? (cid.get(s.customer_code) ?? null) : null,
        customerCode: s.customer_code ?? "ALL",
        productId: s.sku ? (pid.get(s.sku) ?? null) : null,
        productSku: s.sku ?? "ALL",
        periodStart: firstOfMonth(pt.period),
        forecastTons: pt.forecast,
        lowerTons: pt.lower,
        upperTons: pt.upper,
        method: s.method,
      })),
    );
    await prisma.$transaction(async (tx) => {
      const done = await tx.forecastRun.updateMany({
        where: { id: runId, status: "RUNNING" },
        data: {
          status: "SUCCEEDED",
          completedAt: new Date(),
          validation: {
            summary: res.validation_summary,
            methodCounts: res.method_summary,
          } as unknown as Prisma.InputJsonValue,
          summary: {
            aggregate: res.aggregate,
            series: res.series.map((s) => ({
              key: s.key,
              customerCode: s.customer_code,
              sku: s.sku,
              method: s.method,
              reason: s.selection_reason,
              validation: s.validation,
              parameters: s.parameters,
              next12: s.next_12_months_tons,
              last12: s.history_last_12_months_tons,
              warnings: s.warnings,
            })),
          } as unknown as Prisma.InputJsonValue,
          warnings: res.warnings,
          computeVersion: res.meta.compute_version,
          runtimeMs: res.meta.runtime_ms,
        },
      });
      if (done.count === 0) throw new Error("Run is no longer RUNNING; result discarded");
      for (let i = 0; i < rows.length; i += 5000) {
        await tx.forecastResult.createMany({ data: rows.slice(i, i + 5000) });
      }
    }, { timeout: 60_000 });
  } catch (err) {
    await prisma.forecastRun.updateMany({
      where: { id: runId, status: "RUNNING" },
      data: { status: "FAILED", completedAt: new Date(), errorMessage: errorMessage(err) },
    });
  }
}
