import "server-only";
import { prisma } from "../prisma";

/**
 * Job state of record lives in Postgres, not in the compute service or in
 * process memory: a run is QUEUED → RUNNING → SUCCEEDED | FAILED | TIMED_OUT.
 * If the executing serverless invocation dies, the run is expired lazily by
 * any reader once `timeoutAt` has passed.
 */
export const ACTIVE = ["QUEUED", "RUNNING"] as const;
export const TERMINAL = ["SUCCEEDED", "FAILED", "TIMED_OUT"] as const;

/** Hard ceiling for any run: route handlers that execute jobs use maxDuration = 300 s. */
export const MAX_RUN_SECONDS = 290;

export function timeoutAt(seconds: number): Date {
  return new Date(Date.now() + Math.min(seconds, MAX_RUN_SECONDS) * 1000);
}

export function remainingMs(deadline: Date): number {
  return Math.max(1000, deadline.getTime() - Date.now() - 3000);
}

export async function expireStaleRuns(): Promise<void> {
  const now = new Date();
  const data = {
    status: "TIMED_OUT" as const,
    completedAt: now,
    errorMessage: "Run exceeded its deadline without completing (worker timed out or was terminated).",
  };
  const where = { status: { in: [...ACTIVE] }, timeoutAt: { lt: now } };
  await Promise.all([
    prisma.optimizationRun.updateMany({ where, data }),
    prisma.simulationRun.updateMany({ where, data }),
    prisma.forecastRun.updateMany({ where, data }),
  ]);
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
