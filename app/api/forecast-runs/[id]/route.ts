import { AppError, handle, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { expireStaleRuns } from "@/lib/services/runs";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Run metadata + aggregate forecast. `?customer=&sku=` adds that series'
 * forecast points (stored ForecastResult rows) and its monthly history.
 */
export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    await expireStaleRuns();
    const { id } = await ctx.params;
    const sp = new URL(req.url).searchParams;
    const run = await prisma.forecastRun.findUnique({ where: { id } });
    if (!run) throw new AppError("Forecast run not found", 404);
    const { parameters, ...meta } = run;
    const level = (parameters as { level?: string }).level ?? "customer_product";

    const customer = sp.get("customer");
    const sku = sp.get("sku");
    let series = null;
    if (customer && sku && run.status === "SUCCEEDED") {
      const [points, history] = await Promise.all([
        prisma.forecastResult.findMany({
          where: { runId: id, customerCode: customer, productSku: sku },
          orderBy: { periodStart: "asc" },
        }),
        prisma.demand.groupBy({
          by: ["periodStart"],
          where: {
            ...(customer !== "ALL" ? { customerLocation: { code: customer } } : {}),
            ...(sku !== "ALL" ? { product: { sku } } : {}),
          },
          _sum: { quantityTons: true },
          orderBy: { periodStart: "asc" },
        }),
      ]);
      series = {
        customer,
        sku,
        history: history.map((h) => ({ period: h.periodStart.toISOString().slice(0, 7), tons: h._sum.quantityTons ?? 0 })),
        forecast: points.map((p) => ({
          period: p.periodStart.toISOString().slice(0, 7),
          forecast: p.forecastTons,
          lower: p.lowerTons,
          upper: p.upperTons,
          method: p.method,
        })),
      };
    }

    let totalHistory: { period: string; tons: number }[] = [];
    if (run.status === "SUCCEEDED") {
      const h = await prisma.demand.groupBy({
        by: ["periodStart"],
        _sum: { quantityTons: true },
        orderBy: { periodStart: "asc" },
      });
      totalHistory = h.map((x) => ({ period: x.periodStart.toISOString().slice(0, 7), tons: x._sum.quantityTons ?? 0 }));
    }
    return json({ ...meta, level, totalHistory, series });
  });
}
