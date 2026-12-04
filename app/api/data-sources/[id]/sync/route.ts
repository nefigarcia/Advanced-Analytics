import { z } from "zod";
import { AppError, handle, json, readJson } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { readEntitySet, sapConfig, sapReadiness, type ConsumptionKind } from "@/lib/sap/datasphere";
import {
  demandMappingSchema,
  mapDemandRows,
  validateMappingAgainstMetadata,
  type InspectedMetadata,
} from "@/lib/sap/mapping";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  /** Dry run (default) reads, maps and validates without writing. */
  dryRun: z.boolean().default(true),
  maxRows: z.number().int().min(1).max(5_000_000).default(200_000),
});

/**
 * Ingests DEMAND from a Datasphere model using the configured explicit mapping.
 * Writes upsert by (customer, product, month) with provenance SAP_DATASPHERE;
 * synthetic rows for the same key are replaced, nothing else is deleted.
 */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await ctx.params;
    const { dryRun, maxRows } = bodySchema.parse(await readJson(req).catch(() => ({})));
    const src = await prisma.dataSourceConfiguration.findUnique({ where: { id } });
    if (!src) throw new AppError("Data source not found", 404);
    if (!src.enabled) throw new AppError("Data source is disabled", 409);
    const readiness = sapReadiness();
    if (!readiness.ready) throw new AppError("SAP Datasphere is not configured", 409, readiness);
    if (src.targetEntity !== "DEMAND") {
      throw new AppError(`Ingestion for target ${src.targetEntity} is not implemented yet; only DEMAND is supported.`, 501);
    }
    const meta = src.metadataCache as (InspectedMetadata & { kind: ConsumptionKind }) | null;
    if (!meta) throw new AppError("Inspect the model's $metadata before syncing", 409);
    const mapping = demandMappingSchema.parse(src.fieldMappings ?? {});
    const mappingErrors = validateMappingAgainstMetadata(mapping, meta);
    if (mappingErrors.length) throw new AppError("Field mapping does not match model metadata", 422, mappingErrors);

    const [customers, products] = await Promise.all([
      prisma.customerLocation.findMany({ select: { id: true, code: true } }),
      prisma.product.findMany({ select: { id: true, sku: true } }),
    ]);
    const known = { customers: new Set(customers.map((c) => c.code)), skus: new Set(products.map((p) => p.sku)) };
    const raw: Record<string, unknown>[] = [];
    const select = Object.values(mapping.fields).filter((f): f is string => !!f);
    for await (const page of readEntitySet(meta.kind, src.spaceId || sapConfig().defaultSpace, src.assetName!, mapping.entitySet, {
      pageSize: src.pageSize, select, filter: mapping.filter, parameters: mapping.parameters, maxRows,
    })) {
      raw.push(...page);
    }
    const { rows, rejected } = mapDemandRows(raw, mapping, known);

    let written = 0;
    if (!dryRun && rows.length) {
      const cid = new Map(customers.map((c) => [c.code, c.id]));
      const pid = new Map(products.map((p) => [p.sku, p.id]));
      for (let i = 0; i < rows.length; i += 500) {
        await prisma.$transaction(
          rows.slice(i, i + 500).map((r) => {
            const periodStart = new Date(`${r.period}-01T00:00:00Z`);
            const key = { customerLocationId: cid.get(r.customerCode)!, productId: pid.get(r.sku)!, periodStart };
            return prisma.demand.upsert({
              where: { customerLocationId_productId_periodStart: key },
              create: { ...key, quantityTons: r.tons, provenance: "SAP_DATASPHERE" },
              update: { quantityTons: r.tons, provenance: "SAP_DATASPHERE" },
            });
          }),
        );
        written += Math.min(500, rows.length - i);
      }
    }
    const message = `${raw.length} source rows → ${rows.length} customer×SKU×month records${dryRun ? " (dry run)" : `, ${written} upserted`}`;
    await prisma.dataSourceConfiguration.update({
      where: { id },
      data: { lastSyncAt: new Date(), lastSyncStatus: dryRun ? "DRY_RUN" : "SUCCEEDED", lastSyncMessage: message },
    });
    return json({ dryRun, sourceRows: raw.length, mappedRecords: rows.length, written, rejected, sample: rows.slice(0, 20), message });
  });
}
