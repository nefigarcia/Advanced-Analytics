import { handle, json, readJson } from "@/lib/api";
import { getScenario, updateScenario } from "@/lib/services/scenario-service";
import { scenarioUpdateSchema } from "@/lib/validations/scenario";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  return handle(async () => json(await getScenario((await ctx.params).id)));
}

/** Scenarios are archived rather than deleted so historical runs stay reproducible. */
export async function PATCH(req: Request, ctx: Ctx) {
  return handle(async () => {
    const { id } = await ctx.params;
    const input = scenarioUpdateSchema.parse(await readJson(req));
    return json(await updateScenario(id, input));
  });
}
