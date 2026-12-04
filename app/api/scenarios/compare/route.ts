import { handle, json, readJson } from "@/lib/api";
import { compare } from "@/lib/services/scenario-service";
import { compareSchema } from "@/lib/validations/scenario";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  return handle(async () => {
    const { scenarioIds, baselineScenarioId } = compareSchema.parse(await readJson(req));
    return json(await compare(scenarioIds, baselineScenarioId));
  });
}
