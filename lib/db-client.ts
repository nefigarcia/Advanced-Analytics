/**
 * Prisma Client factory (no `server-only` guard so CLI scripts — seed,
 * preflight — can use it). Application code imports `lib/prisma.ts` instead.
 *
 * Prisma ORM 7 requires either a driver adapter or an Accelerate URL:
 *   postgres://… / postgresql://…   → @prisma/adapter-pg (direct TCP; Prisma Postgres pools server-side)
 *   prisma+postgres://…             → accelerateUrl
 */
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

export function createPrismaClient(url: string | undefined = process.env.DATABASE_URL): PrismaClient {
  if (!url) {
    throw new Error(
      "DATABASE_URL is not set. Copy .env.example to .env and add your Prisma Postgres connection string.",
    );
  }
  const log: ("warn" | "error")[] = process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"];
  if (url.startsWith("prisma+postgres://") || url.startsWith("prisma://")) {
    return new PrismaClient({ accelerateUrl: url, log });
  }
  const adapter = new PrismaPg({
    connectionString: url,
    max: Number(process.env.DATABASE_POOL_MAX ?? 5),
    connectionTimeoutMillis: 15_000,
    idleTimeoutMillis: 30_000,
  });
  return new PrismaClient({ adapter, log });
}

export type { PrismaClient };
