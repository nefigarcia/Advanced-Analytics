import { handle, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import type { FacilityResult } from "@/lib/validations/compute";

export const dynamic = "force-dynamic";

/**
 * Map data: nodes (facilities, demand regions) and — when `runId` is given —
 * solver flows aggregated per lane across SKUs plus per-facility utilisation.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const runId = new URL(req.url).searchParams.get("runId");
    const now = new Date();
    const latest = await prisma.demand.aggregate({ _max: { periodStart: true } });
    const max = latest._max.periodStart;
    const from = max ? new Date(Date.UTC(max.getUTCFullYear(), max.getUTCMonth() - 11, 1)) : new Date(0);

    const [facilities, customers, demand, run] = await Promise.all([
      prisma.facility.findMany({
        include: {
          facilityType: true,
          capacities: { where: { effectiveFrom: { lte: now }, productId: null }, orderBy: { effectiveFrom: "desc" }, take: 1 },
          costs: { where: { effectiveFrom: { lte: now } }, orderBy: { effectiveFrom: "desc" }, take: 1 },
        },
      }),
      prisma.customerLocation.findMany(),
      prisma.demand.groupBy({ by: ["customerLocationId"], where: { periodStart: { gte: from } }, _sum: { quantityTons: true } }),
      runId
        ? prisma.optimizationRun.findUnique({
            where: { id: runId },
            select: {
              id: true, status: true, solverStatus: true, facilityResults: true, totalAnnualCostUsd: true,
              scenario: { select: { name: true } },
              allocations: { select: { legType: true, originCode: true, destinationCode: true, quantityTons: true, transportCostUsd: true, distanceMiles: true } },
            },
          })
        : null,
    ]);
    const demandBy = new Map(demand.map((d) => [d.customerLocationId, d._sum.quantityTons ?? 0]));
    const results = new Map(((run?.facilityResults as FacilityResult[] | null) ?? []).map((f) => [f.code, f]));

    const lanes = new Map<string, { leg: string; origin: string; destination: string; tons: number; costUsd: number; miles: number }>();
    for (const a of run?.allocations ?? []) {
      const key = `${a.legType}|${a.originCode}|${a.destinationCode}`;
      const l = lanes.get(key) ?? { leg: a.legType, origin: a.originCode, destination: a.destinationCode, tons: 0, costUsd: 0, miles: a.distanceMiles };
      l.tons += a.quantityTons;
      l.costUsd += a.transportCostUsd;
      lanes.set(key, l);
    }

    return json({
      run: run ? { id: run.id, status: run.status, solverStatus: run.solverStatus, scenarioName: run.scenario.name, totalAnnualCostUsd: run.totalAnnualCostUsd } : null,
      facilities: facilities.map((f) => {
        const r = results.get(f.code);
        return {
          code: f.code,
          name: f.name,
          type: f.facilityType.code,
          status: f.status,
          city: f.city,
          state: f.state,
          latitude: f.latitude,
          longitude: f.longitude,
          provenance: f.provenance,
          capacityTons: f.capacities[0]?.throughputTonsPerYear ?? null,
          fixedAnnualCostUsd: f.costs[0]?.fixedAnnualCostUsd ?? null,
          result: r
            ? { isOpen: r.is_open, newlyOpened: r.newly_opened, closed: r.closed, throughputTons: r.throughput_tons, utilizationPct: r.utilization_pct, customersServed: r.customers_served }
            : null,
        };
      }),
      customers: customers.map((c) => ({
        code: c.code,
        name: c.name,
        region: c.region,
        city: c.city,
        state: c.state,
        latitude: c.latitude,
        longitude: c.longitude,
        provenance: c.provenance,
        demandLast12mTons: demandBy.get(c.id) ?? 0,
      })),
      lanes: [...lanes.values()],
    });
  });
}
