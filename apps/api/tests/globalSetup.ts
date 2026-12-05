// globalSetup.ts — runs ONCE before all test files: wipe the test database and apply migrations,
// so every run starts from exactly the schema in migrations/ (no leftovers from old runs).
import { runMigrations } from "../src/db/migrate.js";
import { TEST_DATABASE_URL, testPool } from "./helpers.js";

export default async function setup(): Promise<void> {
  // Guard: this DROPs everything, so refuse to run against anything that isn't a *_test database.
  const dbName = new URL(TEST_DATABASE_URL).pathname.slice(1);
  if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to wipe "${dbName}": test database name must end with _test`);
  }
  const db = testPool();
  try {
    await db.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    await runMigrations(db);
  } finally {
    await db.end();
  }
}
