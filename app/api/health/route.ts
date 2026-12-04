import { json } from "@/lib/api";
import { compute } from "@/lib/compute-client";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** System status for the Settings page. Never returns secrets — only whether they are configured. */
export async function GET() {
  const started = Date.now();
  const [db, computeStatus] = await Promise.all([
    (async () => {
      try {
        const t = Date.now();
        await prisma.$queryRaw`SELECT 1`;
        const latency = Date.now() - t;
        let migrations: { name: string; finishedAt: string | null }[] = [];
        try {
          const rows = await prisma.$queryRaw<{ migration_name: string; finished_at: Date | null }[]>`
            SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY started_at`;
          migrations = rows.map((r) => ({ name: r.migration_name, finishedAt: r.finished_at?.toISOString() ?? null }));
        } catch {
          /* table absent: migrations not applied */
        }
        const [facilities, demandRows] = await Promise.all([prisma.facility.count(), prisma.demand.count()]);
        return { ok: true, latencyMs: latency, migrations, counts: { facilities, demandRows } };
      } catch (e) {
        return { ok: false, error: (e as Error).message.split("\n").slice(-1)[0] };
      }
    })(),
    (async () => {
      try {
        return { ok: true, ...(await compute.health()) };
      } catch (e) {
        return { ok: false, error: (e as Error).message };
      }
    })(),
  ]);

  const dbUrl = process.env.DATABASE_URL ?? "";
  return json({
    ok: db.ok && computeStatus.ok,
    checkedInMs: Date.now() - started,
    database: {
      ...db,
      configured: !!dbUrl,
      driver: dbUrl.startsWith("prisma+postgres://") ? "accelerate" : dbUrl ? "adapter-pg" : null,
      host: (() => {
        try {
          return dbUrl ? new URL(dbUrl.replace(/^prisma\+/, "")).hostname : null;
        } catch {
          return null;
        }
      })(),
      directUrlConfigured: !!process.env.DIRECT_URL,
    },
    compute: {
      ...computeStatus,
      url: process.env.PYTHON_API_URL || "http://localhost:8000",
      apiKeyConfigured: !!process.env.COMPUTE_API_KEY && process.env.COMPUTE_API_KEY !== "replace-with-secure-value",
    },
    sap: {
      enabled: process.env.SAP_DATASPHERE_ENABLED === "true",
      hostConfigured: !!process.env.SAP_DATASPHERE_HOST,
      credentialsConfigured: !!process.env.SAP_DATASPHERE_CLIENT_ID && !!process.env.SAP_DATASPHERE_CLIENT_SECRET,
    },
    environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV,
  });
}
