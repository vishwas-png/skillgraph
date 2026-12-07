// outbox.test.ts — the outbox worker against real Postgres (fake graph): sync, delete, retry with
// backoff, dead-lettering after N tries, and SKIP LOCKED (a locked row is skipped, not waited on).
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { backoffMs, processOutboxBatch } from "../../src/worker/outbox.js";
import { FakeGraph, FakeMl } from "../fakes.js";
import { bearer, RESUME_TEXT, resetDb, signUp, testConfig, testPool } from "../helpers.js";

const db = testPool();
const graph = new FakeGraph();
const app = createApp({ config: testConfig(), db, ml: new FakeMl(), graph, search: null });

beforeEach(async () => {
  await resetDb(db);
  graph.down = false;
  graph.failUpserts = 0;
  graph.candidates.clear();
});
afterAll(() => db.end());

async function newResume() {
  const { token } = await signUp(app);
  const res = await request(app)
    .post("/resumes")
    .set(bearer(token))
    .send({ title: "CV", text: RESUME_TEXT });
  return { token, id: res.body.id as string };
}
const outbox = async () =>
  (
    await db.query(
      "SELECT entity_id, status, attempts, last_error, next_run_at > now() AS later FROM graph_outbox ORDER BY id",
    )
  ).rows;

it("syncs a new resume into the graph and marks the row done", async () => {
  const { id } = await newResume();
  expect(await processOutboxBatch(db, { graph })).toEqual({ done: 1, retried: 0, failed: 0 });
  expect(
    graph.candidates
      .get(id)
      ?.map((s) => s.name)
      .sort(),
  ).toContain("python");
  expect((await outbox())[0]).toMatchObject({ status: "done", attempts: 1, last_error: null });
  // nothing left to do: the next batch is empty
  expect(await processOutboxBatch(db, { graph })).toEqual({ done: 0, retried: 0, failed: 0 });
});

it("a deleted resume is removed from the graph (the row outlives the resume)", async () => {
  const { token, id } = await newResume();
  await processOutboxBatch(db, { graph });
  expect(graph.candidates.has(id)).toBe(true);
  expect((await request(app).delete(`/resumes/${id}`).set(bearer(token))).status).toBe(204);
  await processOutboxBatch(db, { graph });
  expect(graph.candidates.has(id)).toBe(false);
});

it("on failure: records the error, backs off, and doesn't retry before next_run_at", async () => {
  await newResume();
  graph.down = true;
  expect(await processOutboxBatch(db, { graph })).toEqual({ done: 0, retried: 1, failed: 0 });
  expect((await outbox())[0]).toMatchObject({ status: "pending", attempts: 1, later: true });
  expect((await outbox())[0].last_error).toMatch(/unavailable/);
  graph.down = false;
  // not due yet → skipped, even though Neo4j is back
  expect(await processOutboxBatch(db, { graph })).toEqual({ done: 0, retried: 0, failed: 0 });
  await db.query("UPDATE graph_outbox SET next_run_at = now()"); // fast-forward time
  expect(await processOutboxBatch(db, { graph })).toEqual({ done: 1, retried: 0, failed: 0 });
});

it("marks the row failed after maxAttempts and stops retrying it", async () => {
  await newResume();
  graph.down = true;
  for (let i = 1; i <= 3; i++) {
    await db.query("UPDATE graph_outbox SET next_run_at = now()");
    const r = await processOutboxBatch(db, { graph }, { maxAttempts: 3 });
    expect(r).toEqual(
      i < 3 ? { done: 0, retried: 1, failed: 0 } : { done: 0, retried: 0, failed: 1 },
    );
  }
  expect((await outbox())[0]).toMatchObject({ status: "failed", attempts: 3 });
  graph.down = false;
  await db.query("UPDATE graph_outbox SET next_run_at = now()");
  expect(await processOutboxBatch(db, { graph })).toEqual({ done: 0, retried: 0, failed: 0 });
});

it("one bad row doesn't block the others in the batch", async () => {
  await newResume();
  await newResume();
  graph.failUpserts = 1; // only the first upsert fails
  expect(await processOutboxBatch(db, { graph })).toEqual({ done: 1, retried: 1, failed: 0 });
});

it("FOR UPDATE SKIP LOCKED: a row locked by another worker is skipped, not waited on", async () => {
  await newResume();
  const other = await db.connect(); // "worker A" holds the row
  try {
    await other.query("BEGIN");
    await other.query("SELECT id FROM graph_outbox FOR UPDATE");
    const started = Date.now();
    // "worker B" returns at once with nothing, instead of blocking until A commits
    expect(await processOutboxBatch(db, { graph })).toEqual({ done: 0, retried: 0, failed: 0 });
    expect(Date.now() - started).toBeLessThan(2_000);
  } finally {
    await other.query("ROLLBACK");
    other.release();
  }
  expect(await processOutboxBatch(db, { graph })).toEqual({ done: 1, retried: 0, failed: 0 });
});

describe("backoffMs", () => {
  it("doubles from 2 s and caps at 5 min (no jitter at random = 0.5)", () => {
    const mid = () => 0.5;
    expect([1, 2, 3, 4].map((a) => backoffMs(a, mid))).toEqual([2_000, 4_000, 8_000, 16_000]);
    expect(backoffMs(30, mid)).toBe(300_000);
  });
  it("jitter stays within ±20 %", () => {
    expect(backoffMs(3, () => 0)).toBe(6_400);
    expect(backoffMs(3, () => 0.999999)).toBe(9_600);
  });
});
