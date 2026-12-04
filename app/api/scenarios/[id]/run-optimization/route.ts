import { after } from "next/server";
import { handle, json } from "@/lib/api";
import { createOptimizationRun, executeOptimizationRun } from "@/lib/services/optimization-service";

export const dynamic = "force-dynamic";
// The solve continues after the 202 response inside this invocation's budget.
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

/**
 * Validates and snapshots the scenario, persists a QUEUED run and returns
 * 202 immediately; the compute call happens in `after()`. Clients poll
 * GET /api/optimization-runs/:id.
 */
export async function POST(_req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await ctx.params;
    const run = await createOptimizationRun(id);
    after(() => executeOptimizationRun(run.id));
    return json(
      { runId: run.id, status: run.status, timeoutAt: run.timeoutAt, warnings: run.warnings, poll: `/api/optimization-runs/${run.id}` },
      202,
    );
  });
}
