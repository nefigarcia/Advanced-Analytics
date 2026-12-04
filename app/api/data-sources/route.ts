import { handle, json } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { sapReadiness } from "@/lib/sap/datasphere";
import { TARGET_FIELDS } from "@/lib/sap/mapping";

export const dynamic = "force-dynamic";

export async function GET() {
  return handle(async () => {
    const sources = await prisma.dataSourceConfiguration.findMany({ orderBy: { name: "asc" } });
    return json({ readiness: sapReadiness(), targetFields: TARGET_FIELDS, sources });
  });
}
