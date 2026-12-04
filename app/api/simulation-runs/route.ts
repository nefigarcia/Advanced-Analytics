import { after } from "next/server";
import { handle, json, readJson } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { expireStaleRuns } from "@/lib/services/runs";
import { createSimulationRun, executeSimulationRun } from "@/lib/services/simulation-service";
import { simulationRunInputSchema } from "@/lib/validations/compute";
import { z } from "zod";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET() {
  return handle(async () => {
    await expireStaleRuns();
    const runs = await prisma.simulationRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true, name: true, status: true, facilityCode: true, replications: true, baseSeed: true,
        createdAt: true, completedAt: true, runtimeMs: true, errorMessage: true, summary: true,
        scenario: { select: { id: true, name: true } },
      },
    });
    return json(runs);
  });
}

/** Standalone simulation (optionally linked to a scenario via scenarioId). */
export async function POST(req: Request) {
  return handle(async () => {
    const body = (await readJson(req)) as Record<string, unknown>;
    const scenarioId = z.string().nullable().optional().parse(body.scenarioId) ?? null;
    const input = simulationRunInputSchema.parse(body);
    const run = await createSimulationRun(input, scenarioId);
    after(() => executeSimulationRun(run.id));
    return json({ runId: run.id, status: run.status, timeoutAt: run.timeoutAt, poll: `/api/simulation-runs/${run.id}` }, 202);
  });
}
