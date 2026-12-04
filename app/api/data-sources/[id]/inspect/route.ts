import { AppError, handle, json } from "@/lib/api";
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { inspectMetadata, sapConfig, sapReadiness, type ConsumptionKind } from "@/lib/sap/datasphere";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Reads the model's $metadata and caches it; mappings are validated against this. */
export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await ctx.params;
    const src = await prisma.dataSourceConfiguration.findUnique({ where: { id } });
    if (!src) throw new AppError("Data source not found", 404);
    const readiness = sapReadiness();
    if (!readiness.ready) throw new AppError("SAP Datasphere is not configured", 409, readiness);
    const space = src.spaceId || sapConfig().defaultSpace;
    if (!space || !src.assetName) throw new AppError("spaceId and assetName are required", 422);
    const kind = (new URL(req.url).searchParams.get("kind") ?? "analytical") as ConsumptionKind;
    const meta = await inspectMetadata(kind, space, src.assetName);
    await prisma.dataSourceConfiguration.update({
      where: { id },
      data: { metadataCache: { kind, ...meta } as unknown as Prisma.InputJsonValue, lastInspectedAt: new Date() },
    });
    return json({ kind, ...meta });
  });
}
