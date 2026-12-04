import { z } from "zod";
import { handle, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  groupBy: z.enum(["month", "region", "product", "customer", "month_product", "month_region"]).default("month"),
  sku: z.string().optional(),
  region: z.string().optional(),
  months: z.coerce.number().int().min(1).max(240).optional(),
});

/** Aggregated demand history (tons). */
export async function GET(req: Request) {
  return handle(async () => {
    const q = querySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
    const latest = await prisma.demand.aggregate({ _max: { periodStart: true } });
    const max = latest._max.periodStart;
    const where = {
      ...(q.sku ? { product: { sku: q.sku } } : {}),
      ...(q.region ? { customerLocation: { region: q.region } } : {}),
      ...(q.months && max
        ? { periodStart: { gte: new Date(Date.UTC(max.getUTCFullYear(), max.getUTCMonth() - (q.months - 1), 1)) } }
        : {}),
    };
    const month = (d: Date) => d.toISOString().slice(0, 7);

    if (q.groupBy === "month") {
      const g = await prisma.demand.groupBy({ by: ["periodStart"], where, _sum: { quantityTons: true }, orderBy: { periodStart: "asc" } });
      return json(g.map((x) => ({ period: month(x.periodStart), tons: x._sum.quantityTons ?? 0 })));
    }

    const [customers, products] = await Promise.all([
      prisma.customerLocation.findMany({ select: { id: true, code: true, name: true, region: true } }),
      prisma.product.findMany({ select: { id: true, sku: true, name: true } }),
    ]);
    const cust = new Map(customers.map((c) => [c.id, c]));
    const prod = new Map(products.map((p) => [p.id, p]));

    if (q.groupBy === "product" || q.groupBy === "customer" || q.groupBy === "region") {
      const by = q.groupBy === "product" ? "productId" : "customerLocationId";
      const g = await prisma.demand.groupBy({ by: [by], where, _sum: { quantityTons: true } });
      const acc = new Map<string, { key: string; label: string; tons: number }>();
      for (const x of g) {
        const id = (x as Record<string, unknown>)[by] as string;
        let key: string;
        let label: string;
        if (q.groupBy === "product") ({ sku: key, name: label } = prod.get(id)!);
        else if (q.groupBy === "customer") ({ code: key, name: label } = cust.get(id)!);
        else key = label = cust.get(id)!.region;
        const e = acc.get(key) ?? { key, label, tons: 0 };
        e.tons += x._sum.quantityTons ?? 0;
        acc.set(key, e);
      }
      return json([...acc.values()].sort((a, b) => b.tons - a.tons));
    }

    // month × product or month × region (wide format for stacked charts)
    const by = q.groupBy === "month_product" ? "productId" : "customerLocationId";
    const g = await prisma.demand.groupBy({ by: ["periodStart", by], where, _sum: { quantityTons: true } });
    const rows = new Map<string, Record<string, number | string>>();
    const keys = new Set<string>();
    for (const x of g) {
      const id = (x as Record<string, unknown>)[by] as string;
      const key = q.groupBy === "month_product" ? prod.get(id)!.sku : cust.get(id)!.region;
      keys.add(key);
      const p = month(x.periodStart);
      const row = rows.get(p) ?? { period: p };
      row[key] = ((row[key] as number) ?? 0) + (x._sum.quantityTons ?? 0);
      rows.set(p, row);
    }
    return json({
      keys: [...keys].sort(),
      rows: [...rows.values()].sort((a, b) => String(a.period).localeCompare(String(b.period))),
    });
  });
}
