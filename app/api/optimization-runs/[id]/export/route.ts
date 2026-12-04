import { AppError, handle } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { toCsv } from "@/lib/utils";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** CSV export of solver allocations (?type=allocations) or facility results (?type=facilities). */
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await ctx.params;
    const type = new URL(req.url).searchParams.get("type") ?? "allocations";
    const run = await prisma.optimizationRun.findUnique({
      where: { id },
      select: { id: true, facilityResults: true, scenario: { select: { name: true } }, allocations: true },
    });
    if (!run) throw new AppError("Optimization run not found", 404);
    let rows: Record<string, unknown>[];
    if (type === "facilities") {
      rows = ((run.facilityResults as Record<string, unknown>[] | null) ?? []).map((f) => ({ run_id: run.id, ...f }));
    } else {
      rows = run.allocations.map((a) => ({
        run_id: run.id,
        leg: a.legType,
        origin: a.originCode,
        destination: a.destinationCode,
        sku: a.productSku,
        tons_per_year: a.quantityTons,
        distance_miles: a.distanceMiles,
        transit_days: a.transitDays,
        transport_cost_usd: a.transportCostUsd,
      }));
    }
    const name = `${run.scenario.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${type}-${run.id}.csv`;
    return new Response(toCsv(rows), {
      headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` },
    });
  });
}
