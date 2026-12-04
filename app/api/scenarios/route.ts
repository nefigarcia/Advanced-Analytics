import { handle, json, readJson } from "@/lib/api";
import { createScenario, listScenarios } from "@/lib/services/scenario-service";
import { scenarioCreateSchema } from "@/lib/validations/scenario";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  return handle(async () => {
    const includeArchived = new URL(req.url).searchParams.get("includeArchived") === "true";
    return json(await listScenarios(includeArchived));
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    const input = scenarioCreateSchema.parse(await readJson(req));
    return json(await createScenario(input), 201);
  });
}
