// helpers.ts — shared test setup: a config for tests, the test DB pool, and small request helpers.
// Integration tests hit a REAL Postgres (skillgraph_test), because mocks can't catch SQL mistakes.
import request from "supertest";
import type { Express } from "express";
import { loadConfig, type Config } from "../src/config.js";
import { createPool, type Db } from "../src/db/pool.js";

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://skillgraph:skillgraph_dev@localhost:5432/skillgraph_test";

export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: TEST_DATABASE_URL,
    JWT_SECRET: "test-secret-that-is-at-least-32-characters-long",
    BCRYPT_ROUNDS: "4", // fast hashing in tests; production default is 12
    OUTBOX_POLL_MS: "0",
    ...overrides,
  });
}

export function testPool(): Db {
  return createPool(TEST_DATABASE_URL);
}

/**
 * Empties every app table between tests. Deleting users cascades to resumes, jobs, their skill
 * links and matches; skills and the outbox have no owner, so they're cleared separately.
 * DELETE, not TRUNCATE: on Docker Desktop (Windows) TRUNCATE took ~4.4 s per call vs ~5 ms for
 * DELETE, because TRUNCATE creates new table files and fsyncs them (LEARNING.md → Stage 1 → What broke).
 */
export async function resetDb(db: Db): Promise<void> {
  await db.query("DELETE FROM users; DELETE FROM skills; DELETE FROM graph_outbox;");
}

let counter = 0;
/** Registers a fresh user and returns its token + id. */
export async function signUp(app: Express, email = `user${++counter}-${Date.now()}@example.com`) {
  const res = await request(app)
    .post("/auth/register")
    .send({ email, password: "correct horse battery" });
  if (res.status !== 201)
    throw new Error(`signUp failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { token: res.body.token as string, userId: res.body.user.id as string, email };
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export const RESUME_TEXT =
  "Backend engineer with 3 years of Python and TypeScript. Built REST APIs with Express and " +
  "FastAPI, deployed on Docker and Kubernetes, PostgreSQL for storage.";
export const JOB_TEXT =
  "We are hiring a backend engineer. Required: Python, PostgreSQL, Docker. " +
  "Nice to have: Kubernetes and React. You will build and run REST APIs.";
