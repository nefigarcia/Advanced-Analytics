/**
 * Create a migration WITHOUT `prisma migrate dev` (which may prompt to reset
 * a drifted shared database). `npm run db:migrate:new -- <name> [--allow-destructive]`
 *
 * Diffs the live database (read-only) against prisma/schema.prisma and writes
 * prisma/migrations/<timestamp>_<name>/migration.sql. Destructive statements
 * (DROP / ALTER … DROP / TRUNCATE) are refused unless --allow-destructive.
 * Review the SQL, commit it, then apply with `npm run db:migrate:deploy`.
 */
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const name = args.find((a) => !a.startsWith("--"));
if (!name || !/^[a-z0-9_]+$/.test(name)) {
  console.error("Usage: npm run db:migrate:new -- <snake_case_name> [--allow-destructive]");
  process.exit(1);
}

const sql = execFileSync(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["prisma", "migrate", "diff", "--from-config-datasource", "--to-schema", "prisma/schema.prisma", "--script"],
  { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], shell: process.platform === "win32" },
);

if (!sql.trim() || /^-- This is an empty migration/m.test(sql)) {
  console.log("Database already matches schema.prisma — no migration needed.");
  process.exit(0);
}

const destructive = sql.split("\n").filter((l) => /\b(DROP\s+(TABLE|COLUMN|TYPE|INDEX|CONSTRAINT)|TRUNCATE|DELETE\s+FROM)\b/i.test(l));
if (destructive.length && !args.includes("--allow-destructive")) {
  console.error("Refusing to write a destructive migration:\n" + destructive.map((l) => `  ${l}`).join("\n"));
  console.error("Re-run with --allow-destructive only after confirming no shared data is affected.");
  process.exit(2);
}

const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
const dir = join("prisma", "migrations", `${stamp}_${name}`);
mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "migration.sql"), sql);
console.log(`Wrote ${dir}/migration.sql — review it, then run \`npm run db:migrate:deploy\`.`);
