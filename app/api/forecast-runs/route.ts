import { after } from "next/server";
import { z } from "zod";
import { handle, json, readJson } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { createForecastRun, executeForecastRun } from "@/lib/services/forecast-service";
import { expireStaleRuns } from "@/lib/services/runs";
import { forecastRunInputSchema } from "@/lib/validations/compute";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET() {
  return handle(async () => {
    await expireStaleRuns();
    const runs = await prisma.forecastRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true, name: true, status: true, horizonMonths: true, method: true, annualGrowthPct: true,
        intervalLevel: true, createdAt: true, completedAt: true, runtimeMs: true, errorMessage: true,
        validation: true, parameters: false,
      },
    });
    return json(runs);
  });
}

export async function POST(req: Request) {
  return handle(async () => {
    const body = (await readJson(req)) as Record<string, unknown>;
    const level = z.enum(["customer_product", "customer", "product", "total"]).default("customer_product").parse(body.level);
    const input = forecastRunInputSchema.parse(body);
    const run = await createForecastRun({ ...input, level });
    after(() => executeForecastRun(run.id));
    return json({ runId: run.id, status: run.status, timeoutAt: run.timeoutAt, poll: `/api/forecast-runs/${run.id}` }, 202);
  });
}
