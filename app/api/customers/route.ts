import { handle, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** Customer demand regions with trailing-12-month demand (tons). */
export async function GET() {
  return handle(async () => {
    const latest = await prisma.demand.aggregate({ _max: { periodStart: true } });
    const max = latest._max.periodStart;
    const from = max ? new Date(Date.UTC(max.getUTCFullYear(), max.getUTCMonth() - 11, 1)) : new Date(0);
    const [customers, sums] = await Promise.all([
      prisma.customerLocation.findMany({ orderBy: { code: "asc" } }),
      prisma.demand.groupBy({ by: ["customerLocationId"], where: { periodStart: { gte: from } }, _sum: { quantityTons: true } }),
    ]);
    const byId = new Map(sums.map((s) => [s.customerLocationId, s._sum.quantityTons ?? 0]));
    return json(customers.map((c) => ({ ...c, demandLast12mTons: byId.get(c.id) ?? 0 })));
  });
}
