// migrate.ts — a tiny SQL migration runner. Applies apps/api/migrations/NNN_*.sql in name order,
// each file in ONE transaction, and records it in schema_migrations so it never runs twice.
// Run: `npm run migrate` (uses DATABASE_URL). Tests call runMigrations() on the test database.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createPool, withTransaction, type Db } from "./pool.js";
import { logger } from "../logger.js";

// Works from src/db (tsx) and dist/db (node): both are two levels below apps/api.
export const MIGRATIONS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../migrations",
);

// Any fixed number works; every runner must use the same one.
const MIGRATION_LOCK_ID = 727_001;

export async function runMigrations(db: Db, dir = MIGRATIONS_DIR): Promise<string[]> {
  await db.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    filename   text PRIMARY KEY,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);

  // Zero-padded names (001_, 002_) make string sort = numeric order.
  const files = (await readdir(dir)).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  const applied: string[] = [];

  // Session-level advisory lock on one connection: if two API containers start at once,
  // the second waits here instead of applying the same migration in parallel.
  const lockClient = await db.connect();
  try {
    await lockClient.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_ID]);
    const done = new Set(
      (
        await lockClient.query<{ filename: string }>("SELECT filename FROM schema_migrations")
      ).rows.map((r) => r.filename),
    );
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(dir, file), "utf8");
      // Postgres DDL is transactional: if line 40 fails, lines 1–39 are rolled back too.
      await withTransaction(db, async (tx) => {
        await tx.query(sql);
        await tx.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
      });
      applied.push(file);
      logger.info("migration applied", { file });
    }
  } finally {
    await lockClient.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_ID]).catch(() => {});
    lockClient.release();
  }
  return applied;
}

// CLI entry point: only runs when this file is executed directly, not when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set");
    process.exit(1);
  }
  const db = createPool(url);
  runMigrations(db)
    .then((applied) =>
      console.log(applied.length ? `applied: ${applied.join(", ")}` : "up to date"),
    )
    .catch((err: unknown) => {
      console.error("migration failed:", err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => db.end());
}
