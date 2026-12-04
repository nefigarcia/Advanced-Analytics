import { handle, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { expireStaleRuns } from "@/lib/services/runs";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return handle(async () => {
    await expireStaleRuns();
    const sp = new URL(req.url).searchParams;
    const scenarioId = sp.get("scenarioId") ?? undefined;
    const take = Math.min(Number(sp.get("limit") ?? 50), 200);
    const runs = await prisma.optimizationRun.findMany({
      where: scenarioId ? { scenarioId } : {},
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true, scenarioId: true, status: true, solverStatus: true, isOptimal: true, totalAnnualCostUsd: true,
        relativeGap: true, solveTimeMs: true, createdAt: true, completedAt: true, errorMessage: true, kpis: true,
        scenario: { select: { name: true, type: true } },
      },
    });
    return json(runs);
  });
}
