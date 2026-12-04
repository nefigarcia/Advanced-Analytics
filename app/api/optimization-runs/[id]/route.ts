import { handle, json, AppError } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { expireStaleRuns } from "@/lib/services/runs";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  return handle(async () => {
    await expireStaleRuns();
    const { id } = await ctx.params;
    const withSnapshot = new URL(req.url).searchParams.get("snapshot") === "true";
    const run = await prisma.optimizationRun.findUnique({
      where: { id },
      omit: withSnapshot ? {} : { inputSnapshot: true },
      include: {
        scenario: { select: { id: true, name: true, type: true } },
        allocations: { orderBy: [{ legType: "asc" }, { originCode: "asc" }, { destinationCode: "asc" }] },
      },
    });
    if (!run) throw new AppError("Optimization run not found", 404);
    return json(run);
  });
}
