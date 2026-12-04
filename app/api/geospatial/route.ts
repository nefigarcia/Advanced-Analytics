import { z } from "zod";
import { handle, json, readJson } from "@/lib/api";
import { compute } from "@/lib/compute-client";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  operation: z.enum(["center_of_gravity", "coverage"]),
  centers: z.number().int().min(1).max(10).default(3),
  serviceRadiusMiles: z.number().positive().max(3000).default(500),
  /** Facility codes used as origins (default: existing warehouses for coverage, candidates for nearest-site). */
  originCodes: z.array(z.string()).optional(),
});

/** Demand-weighted centre-of-gravity and service coverage, computed by the Python service. */
export async function POST(req: Request) {
  return handle(async () => {
    const body = bodySchema.parse(await readJson(req));
    const latest = await prisma.demand.aggregate({ _max: { periodStart: true } });
    const max = latest._max.periodStart;
    const from = max ? new Date(Date.UTC(max.getUTCFullYear(), max.getUTCMonth() - 11, 1)) : new Date(0);
    const [customers, demand, facilities] = await Promise.all([
      prisma.customerLocation.findMany(),
      prisma.demand.groupBy({ by: ["customerLocationId"], where: { periodStart: { gte: from } }, _sum: { quantityTons: true } }),
      prisma.facility.findMany({ include: { facilityType: true } }),
    ]);
    const d = new Map(demand.map((x) => [x.customerLocationId, x._sum.quantityTons ?? 0]));
    const defaultOrigins = facilities.filter((f) =>
      f.facilityType.isDistribution && (body.operation === "coverage" ? f.status === "EXISTING" : f.status !== "CLOSED"),
    );
    const origins = body.originCodes ? facilities.filter((f) => body.originCodes!.includes(f.code)) : defaultOrigins;
    const res = await compute.geospatial({
      operation: body.operation,
      centers: body.centers,
      service_radius_miles: body.serviceRadiusMiles,
      origins: origins.map((f) => ({ code: f.code, latitude: f.latitude, longitude: f.longitude })),
      destinations: customers.map((c) => ({ code: c.code, latitude: c.latitude, longitude: c.longitude, weight: d.get(c.id) ?? 0 })),
    });
    return json(res);
  });
}
