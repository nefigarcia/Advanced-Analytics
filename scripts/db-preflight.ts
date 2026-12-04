/**
 * Read-only database preflight: `npm run db:preflight`
 *
 * Reports, without changing anything:
 *  - which local migrations are applied / pending / failed
 *  - pre-existing tables or enum types whose names collide with ones this
 *    project's pending migrations would create (shared-database protection)
 *  - a non-empty database that has never been managed by Prisma Migrate
 *
 * With --require-safe it exits non-zero when applying pending migrations could
 * conflict with existing objects; `npm run db:migrate:deploy` runs it first.
 */
import "dotenv/config";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";

const requireSafe = process.argv.includes("--require-safe");
const url = process.env.DIRECT_URL || process.env.DATABASE_URL;
if (!url) {
  console.error("DIRECT_URL / DATABASE_URL not set.");
  process.exit(1);
}
if (url.startsWith("prisma+postgres://")) {
  console.error("Preflight needs a direct postgres:// URL. Set DIRECT_URL to the TCP connection string.");
  process.exit(1);
}

const migrationsDir = join(process.cwd(), "prisma", "migrations");
const local = existsSync(migrationsDir)
  ? readdirSync(migrationsDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort()
  : [];

function objectsCreatedBy(migration: string) {
  const sql = readFileSync(join(migrationsDir, migration, "migration.sql"), "utf8");
  return {
    tables: [...sql.matchAll(/CREATE TABLE "([^"]+)"/g)].map((m) => m[1]),
    types: [...sql.matchAll(/CREATE TYPE "([^"]+)"/g)].map((m) => m[1]),
  };
}

async function main() {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const { rows: tableRows } = await client.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`,
    );
    const { rows: typeRows } = await client.query<{ typname: string }>(
      `SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e'`,
    );
    const tables = new Set(tableRows.map((r) => r.table_name));
    const types = new Set(typeRows.map((r) => r.typname));
    const managed = tables.has("_prisma_migrations");

    let applied: { migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }[] = [];
    if (managed) {
      applied = (await client.query(`SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY started_at`)).rows;
    }
    const appliedOk = new Set(applied.filter((m) => m.finished_at && !m.rolled_back_at).map((m) => m.migration_name));
    const failed = applied.filter((m) => !m.finished_at && !m.rolled_back_at).map((m) => m.migration_name);
    const pending = local.filter((m) => !appliedOk.has(m));
    const unknownApplied = [...appliedOk].filter((m) => !local.includes(m));

    const conflicts: string[] = [];
    for (const m of pending) {
      const o = objectsCreatedBy(m);
      for (const t of o.tables) if (tables.has(t)) conflicts.push(`table "${t}" already exists (created by pending ${m})`);
      for (const t of o.types) if (types.has(t)) conflicts.push(`enum type "${t}" already exists (created by pending ${m})`);
    }

    const host = new URL(url!).hostname;
    console.log(`\nDatabase: ${host}`);
    console.log(`Tables in public schema: ${tables.size}${managed ? " (Prisma Migrate managed)" : ""}`);
    console.log(`Local migrations: ${local.length} | applied: ${appliedOk.size} | pending: ${pending.length}`);
    if (pending.length) console.log(`  pending: ${pending.join(", ")}`);
    if (unknownApplied.length) console.log(`  ⚠ applied in DB but missing locally: ${unknownApplied.join(", ")}`);
    if (failed.length) console.log(`  ✖ failed (needs manual resolution): ${failed.join(", ")}`);
    if (!managed && tables.size > 0) {
      console.log(
        `  ⚠ Database is non-empty and not managed by Prisma Migrate. \`migrate deploy\` will refuse (P3005).\n` +
          `    Do NOT reset it. Review existing objects; deploy into a dedicated database or schema instead.`,
      );
    }
    if (conflicts.length) {
      console.log("\n✖ Conflicts — applying pending migrations would collide with existing objects:");
      conflicts.forEach((c) => console.log(`   - ${c}`));
      console.log("  Existing data was NOT modified. Resolve manually (separate database/schema or rename models).");
    } else {
      console.log("\n✔ No naming conflicts for pending migrations.");
    }

    const unsafe = conflicts.length > 0 || failed.length > 0 || (!managed && tables.size > 0 && pending.length > 0);
    if (requireSafe && unsafe) {
      console.error("\nPreflight failed: refusing to run `prisma migrate deploy`.");
      process.exitCode = 2;
    }
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error("Preflight error:", e.message);
  process.exitCode = 1;
});
