import { z } from "zod";
import { handle, json, readJson } from "@/lib/api";
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const patchSchema = z.object({
  enabled: z.boolean().optional(),
  spaceId: z.string().max(200).nullable().optional(),
  assetName: z.string().max(200).nullable().optional(),
  pageSize: z.number().int().min(100).max(50_000).optional(),
  fieldMappings: z.record(z.string(), z.unknown()).nullable().optional(),
});

export async function PATCH(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await ctx.params;
    const { fieldMappings, ...rest } = patchSchema.parse(await readJson(req));
    const updated = await prisma.dataSourceConfiguration.update({
      where: { id },
      data: {
        ...rest,
        ...(fieldMappings !== undefined
          ? { fieldMappings: fieldMappings === null ? undefined : (fieldMappings as Prisma.InputJsonValue) }
          : {}),
      },
    });
    return json(updated);
  });
}
