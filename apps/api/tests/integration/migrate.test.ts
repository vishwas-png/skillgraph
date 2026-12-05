// migrate.test.ts — the runner is idempotent: a second run applies nothing.
import { afterAll, describe, expect, it } from "vitest";
import { runMigrations } from "../../src/db/migrate.js";
import { testPool } from "../helpers.js";

const db = testPool();
afterAll(() => db.end());

describe("runMigrations", () => {
  it("records applied files and skips them next time", async () => {
    // globalSetup already applied everything, so this run must be a no-op.
    expect(await runMigrations(db)).toEqual([]);
    const { rows } = await db.query("SELECT filename FROM schema_migrations ORDER BY filename");
    expect(rows.map((r) => r.filename)).toContain("001_init.sql");
  });
});
