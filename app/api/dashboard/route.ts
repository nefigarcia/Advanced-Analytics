import { handle, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { expireStaleRuns } from "@/lib/services/runs";

export const dynamic = "force-dynamic";

/** Executive overview: every number comes from persisted data or persisted solver output. */
export async function GET() {
  return handle(async () => {
    await expireStaleRuns();
    const now = new Date();
    const latest = await prisma.demand.aggregate({ _max: { periodStart: true }, _min: { periodStart: true } });
    const max = latest._max.periodStart;
    const from12 = max ? new Date(Date.UTC(max.getUTCFullYear(), max.getUTCMonth() - 11, 1)) : null;
    const from24 = max ? new Date(Date.UTC(max.getUTCFullYear(), max.getUTCMonth() - 23, 1)) : null;

    const [facilities, customers, last12, prior12, monthly, baselineScenario, recentOpt, recentSim, recentFc, provenance] =
      await Promise.all([
        prisma.facility.findMany({
          include: {
            facilityType: true,
            capacities: { where: { effectiveFrom: { lte: now }, productId: null }, orderBy: { effectiveFrom: "desc" }, take: 1 },
          },
        }),
        prisma.customerLocation.count(),
        from12 ? prisma.demand.aggregate({ where: { periodStart: { gte: from12 } }, _sum: { quantityTons: true } }) : null,
        from24 && from12
          ? prisma.demand.aggregate({ where: { periodStart: { gte: from24, lt: from12 } }, _sum: { quantityTons: true } })
          : null,
        prisma.demand.groupBy({ by: ["periodStart"], _sum: { quantityTons: true }, orderBy: { periodStart: "asc" } }),
        prisma.scenario.findFirst({
          where: { type: "BASELINE", status: { not: "ARCHIVED" } },
          orderBy: [{ isExample: "desc" }, { createdAt: "asc" }],
          include: {
            optimizationRuns: {
              where: { status: "SUCCEEDED", solverStatus: { in: ["OPTIMAL", "FEASIBLE"] } },
              orderBy: { createdAt: "desc" },
              take: 1,
              select: { id: true, createdAt: true, totalAnnualCostUsd: true, costBreakdown: true, kpis: true, facilityResults: true, solverStatus: true, relativeGap: true },
            },
          },
        }),
        prisma.optimizationRun.findMany({
          orderBy: { createdAt: "desc" },
          take: 6,
          select: { id: true, status: true, solverStatus: true, totalAnnualCostUsd: true, createdAt: true, scenario: { select: { id: true, name: true } } },
        }),
        prisma.simulationRun.findMany({
          orderBy: { createdAt: "desc" },
          take: 4,
          select: { id: true, name: true, status: true, facilityCode: true, createdAt: true },
        }),
        prisma.forecastRun.findMany({
          orderBy: { createdAt: "desc" },
          take: 4,
          select: { id: true, name: true, status: true, horizonMonths: true, createdAt: true },
        }),
        prisma.facility.groupBy({ by: ["provenance"], _count: true }),
      ]);

    const warehouses = facilities.filter((f) => f.facilityType.isDistribution);
    const existing = warehouses.filter((f) => f.status === "EXISTING");
    const capacity = existing.reduce((s, f) => s + (f.capacities[0]?.throughputTonsPerYear ?? 0), 0);
    const demand12 = last12?._sum.quantityTons ?? 0;
    const demandPrior = prior12?._sum.quantityTons ?? null;

    return json({
      network: {
        plants: facilities.filter((f) => f.facilityType.isProduction).length,
        existingWarehouses: existing.length,
        candidateWarehouses: warehouses.filter((f) => f.status === "CANDIDATE").length,
        customerRegions: customers,
        existingCapacityTons: capacity,
      },
      demand: {
        last12mTons: demand12,
        prior12mTons: demandPrior,
        yoyGrowthPct: demandPrior ? ((demand12 - demandPrior) / demandPrior) * 100 : null,
        capacityCoveragePct: demand12 ? (capacity / demand12) * 100 : null,
        historyFrom: latest._min.periodStart?.toISOString().slice(0, 7) ?? null,
        historyTo: max?.toISOString().slice(0, 7) ?? null,
        monthly: monthly.map((m) => ({ period: m.periodStart.toISOString().slice(0, 7), tons: m._sum.quantityTons ?? 0 })),
      },
      baseline: baselineScenario
        ? { scenarioId: baselineScenario.id, scenarioName: baselineScenario.name, run: baselineScenario.optimizationRuns[0] ?? null }
        : null,
      recent: { optimization: recentOpt, simulation: recentSim, forecast: recentFc },
      provenance: provenance.map((p) => ({ provenance: p.provenance, facilities: p._count })),
    });
  });
}
