// pool.ts — the Postgres connection pool and withTransaction().
// A pool reuses a few open connections instead of paying a TCP + auth handshake on every query.
import pg from "pg";
import { logger } from "../logger.js";

export type Db = pg.Pool;
export type Tx = pg.PoolClient;

export function createPool(connectionString: string): Db {
  const pool = new pg.Pool({
    connectionString,
    max: 10, // Postgres in compose allows 50; 10 per API instance leaves room for several.
    connectionTimeoutMillis: 5_000, // fail fast if the DB is unreachable, don't hang the request
    idleTimeoutMillis: 30_000,
    // Server-side cap on any single statement: a runaway query can't hold a connection forever.
    statement_timeout: 10_000,
  });
  // An idle client can error (e.g. DB restarted). Without this listener Node crashes the process.
  pool.on("error", (err) => logger.error("idle postgres client error", { err: err.message }));
  return pool;
}

/**
 * Runs `fn` inside BEGIN/COMMIT on one dedicated connection. Any throw → ROLLBACK, then rethrow.
 * The `finally` always releases the connection; forgetting that leaks it and the pool runs dry.
 */
export async function withTransaction<T>(db: Db, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined); // connection may already be broken
    throw err;
  } finally {
    client.release();
  }
}

/** Postgres error codes we handle on purpose (see docs/data-model.md). */
export const PG = {
  UNIQUE_VIOLATION: "23505",
  FOREIGN_KEY_VIOLATION: "23503",
} as const;

export function pgErrorCode(err: unknown): string | undefined {
  return typeof err === "object" && err !== null && "code" in err
    ? String((err as { code: unknown }).code)
    : undefined;
}
