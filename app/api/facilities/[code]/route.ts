import { z } from "zod";
import { AppError, handle, json, readJson } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ code: string }> };

const patchSchema = z.object({
  mustRemainOpen: z.boolean().optional(),
  cost: z
    .object({
      fixedAnnualCostUsd: z.number().min(0),
      handlingCostPerTonUsd: z.number().min(0),
      openingCapexUsd: z.number().min(0),
      closingCostUsd: z.number().min(0),
    })
    .optional(),
  capacity: z
    .object({
      throughputTonsPerYear: z.number().min(0),
      storageTons: z.number().min(0).nullable(),
    })
    .optional(),
});

/**
 * Cost/capacity edits create a new effective-dated record (today), keeping
 * prior values for audit; past optimization runs are unaffected because they
 * carry their own input snapshot.
 */
export async function PATCH(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { code } = await ctx.params;
    const input = patchSchema.parse(await readJson(req));
    const facility = await prisma.facility.findUnique({ where: { code } });
    if (!facility) throw new AppError(`Facility ${code} not found`, 404);
    const today = new Date(new Date().toISOString().slice(0, 10));

    await prisma.$transaction(async (tx) => {
      if (input.mustRemainOpen !== undefined) {
        await tx.facility.update({ where: { id: facility.id }, data: { mustRemainOpen: input.mustRemainOpen } });
      }
      if (input.cost) {
        await tx.facilityCost.upsert({
          where: { facilityId_effectiveFrom: { facilityId: facility.id, effectiveFrom: today } },
          create: { facilityId: facility.id, effectiveFrom: today, ...input.cost },
          update: input.cost,
        });
      }
      if (input.capacity) {
        const existing = await tx.facilityCapacity.findFirst({
          where: { facilityId: facility.id, productId: null, effectiveFrom: today },
        });
        const prev = await tx.facilityCapacity.findFirst({
          where: { facilityId: facility.id, productId: null },
          orderBy: { effectiveFrom: "desc" },
        });
        if (existing) {
          await tx.facilityCapacity.update({ where: { id: existing.id }, data: input.capacity });
        } else {
          await tx.facilityCapacity.create({
            data: { facilityId: facility.id, productId: null, effectiveFrom: today, dockDoors: prev?.dockDoors ?? null, ...input.capacity },
          });
        }
      }
    });
    return json({ ok: true, code, effectiveFrom: today.toISOString().slice(0, 10) });
  });
}
