import "dotenv/config";
import { defineConfig } from "prisma/config";

/**
 * Prisma ORM 7 configuration.
 *
 * The CLI (migrate deploy/status, studio, seed) talks to the database over a
 * direct TCP connection: DIRECT_URL when provided, otherwise DATABASE_URL.
 * The runtime Prisma Client is configured separately in lib/prisma.ts.
 *
 * `process.env` is read directly (rather than `env()`) so commands that do not
 * need a database — `prisma generate`, `prisma validate` — work without one,
 * e.g. during `npm install` on Vercel before env vars are relevant.
 */
const cliUrl = process.env.DIRECT_URL || process.env.DATABASE_URL;

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  ...(cliUrl ? { datasource: { url: cliUrl } } : {}),
});
