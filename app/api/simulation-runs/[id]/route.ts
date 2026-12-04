import { AppError, handle, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { expireStaleRuns } from "@/lib/services/runs";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  return handle(async () => {
    await expireStaleRuns();
    const { id } = await ctx.params;
    const run = await prisma.simulationRun.findUnique({
      where: { id },
      include: { results: { orderBy: { replication: "asc" } }, scenario: { select: { id: true, name: true } } },
    });
    if (!run) throw new AppError("Simulation run not found", 404);
    return json(run);
  });
}
