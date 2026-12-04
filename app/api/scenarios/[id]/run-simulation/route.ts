import { after } from "next/server";
import { handle, json, readJson } from "@/lib/api";
import { createSimulationRun, executeSimulationRun } from "@/lib/services/simulation-service";
import { simulationRunInputSchema } from "@/lib/validations/compute";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await ctx.params;
    const input = simulationRunInputSchema.parse(await readJson(req));
    const run = await createSimulationRun(input, id);
    after(() => executeSimulationRun(run.id));
    return json({ runId: run.id, status: run.status, timeoutAt: run.timeoutAt, poll: `/api/simulation-runs/${run.id}` }, 202);
  });
}
