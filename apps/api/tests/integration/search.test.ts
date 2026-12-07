// search.test.ts — Stage 6 against real Postgres with a fake ML service and fake Elasticsearch:
// outbox → search sync (index, delete, independence from the graph target), similar jobs
// (hybrid + Postgres fallback + ownership), and the gap-advice chat (retrieval, citations, 404).
import request from "supertest";
import { afterAll, beforeEach, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { processOutboxBatch } from "../../src/worker/outbox.js";
import { reindexAll } from "../../src/search/reindex.js";
import { FakeGraph, FakeMl, FakeSearch } from "../fakes.js";
import {
  bearer,
  JOB_TEXT,
  RESUME_TEXT,
  resetDb,
  signUp,
  testConfig,
  testPool,
} from "../helpers.js";

const db = testPool();
const ml = new FakeMl();
const graph = new FakeGraph();
const search = new FakeSearch();
const app = createApp({ config: testConfig(), db, ml, graph, search });
const handlers = { graph, search: { client: search, ml } };

const FRONTEND =
  "Frontend engineer. Required: React, TypeScript and JavaScript for a design system. Nice to have: Docker.";
const DATA =
  "Data engineer. Required: Python, PostgreSQL and Docker pipelines on Kubernetes. Nice to have: Go.";

beforeEach(async () => {
  await resetDb(db);
  ml.calls = [];
  ml.embedFails = false;
  ml.adviceAnswer = null;
  search.down = false;
  search.jobs.clear();
  search.notes.clear();
  graph.down = false;
});
afterAll(() => db.end());

async function addJob(token: string, title: string, description: string): Promise<string> {
  const res = await request(app).post("/jobs").set(bearer(token)).send({ title, description });
  expect(res.status).toBe(201);
  return res.body.id as string;
}

it("creating a job writes one outbox row per target; the worker indexes it with a vector", async () => {
  const { token, userId } = await signUp(app);
  const jobId = await addJob(token, "Backend", JOB_TEXT);
  const { rows } = await db.query("SELECT target FROM graph_outbox ORDER BY target");
  expect(rows.map((r) => r.target)).toEqual(["graph", "search"]);

  expect(await processOutboxBatch(db, handlers)).toEqual({ done: 2, retried: 0, failed: 0 });
  const doc = search.jobs.get(jobId)!;
  expect(doc.userId).toBe(userId);
  expect(doc.skills).toContain("python");
  expect(doc.vector).toHaveLength(16);
  expect(ml.calls.find((c) => c.method === "embed")?.arg).toMatchObject({ kind: "passage" });
});

it("a search outage retries only the search row; the graph row still syncs", async () => {
  const { token } = await signUp(app);
  await addJob(token, "Backend", JOB_TEXT);
  search.down = true;
  expect(await processOutboxBatch(db, handlers)).toEqual({ done: 1, retried: 1, failed: 0 });
  const { rows } = await db.query("SELECT target, status FROM graph_outbox ORDER BY target");
  expect(rows).toEqual([
    { target: "graph", status: "done" },
    { target: "search", status: "pending" },
  ]);
});

it("a worker without a search handler leaves search rows pending for later", async () => {
  const { token } = await signUp(app);
  const jobId = await addJob(token, "Backend", JOB_TEXT);
  expect(await processOutboxBatch(db, { graph })).toEqual({ done: 1, retried: 0, failed: 0 });
  expect(search.jobs.has(jobId)).toBe(false);
  expect(await processOutboxBatch(db, handlers)).toEqual({ done: 1, retried: 0, failed: 0 });
  expect(search.jobs.has(jobId)).toBe(true);
});

it("deleting a job removes it from the index", async () => {
  const { token } = await signUp(app);
  const jobId = await addJob(token, "Backend", JOB_TEXT);
  await processOutboxBatch(db, handlers);
  await request(app).delete(`/jobs/${jobId}`).set(bearer(token)).expect(204);
  await processOutboxBatch(db, handlers);
  expect(search.jobs.has(jobId)).toBe(false);
});

it("similar jobs: hybrid ranking, own jobs only, never the job itself", async () => {
  const a = await signUp(app);
  const b = await signUp(app);
  const backend = await addJob(a.token, "Backend", JOB_TEXT);
  const data = await addJob(a.token, "Data", DATA);
  const frontend = await addJob(a.token, "Frontend", FRONTEND);
  const othersJob = await addJob(b.token, "Backend too", JOB_TEXT); // identical text, other user
  await processOutboxBatch(db, handlers);

  const res = await request(app).get(`/jobs/${backend}/similar?limit=5`).set(bearer(a.token));
  expect(res.status).toBe(200);
  expect(res.body.mode).toBe("hybrid");
  const ids = res.body.items.map((i: { jobId: string }) => i.jobId);
  expect(ids[0]).toBe(data); // shares python, postgresql, docker, kubernetes
  expect(ids).toContain(frontend);
  expect(ids).not.toContain(backend);
  expect(ids).not.toContain(othersJob);
  expect(res.body.items[0]).toMatchObject({ title: "Data", company: null });
});

it("similar jobs drops stale index entries that Postgres no longer has", async () => {
  const { token } = await signUp(app);
  const backend = await addJob(token, "Backend", JOB_TEXT);
  const data = await addJob(token, "Data", DATA);
  await processOutboxBatch(db, handlers);
  await db.query("DELETE FROM jobs WHERE id = $1", [data]); // outbox not drained yet → index stale
  const res = await request(app).get(`/jobs/${backend}/similar`).set(bearer(token));
  expect(res.body.items).toEqual([]);
});

it("similar jobs falls back to shared skills in Postgres when search is down", async () => {
  const { token } = await signUp(app);
  const backend = await addJob(token, "Backend", JOB_TEXT);
  const data = await addJob(token, "Data", DATA);
  const frontend = await addJob(token, "Frontend", FRONTEND);
  search.down = true;
  const res = await request(app).get(`/jobs/${backend}/similar`).set(bearer(token));
  expect(res.status).toBe(200);
  expect(res.body.mode).toBe("postgres");
  expect(res.body.items.map((i: { jobId: string }) => i.jobId)).toEqual([data, frontend]);
});

it("similar jobs still works keyword-only when embedding fails", async () => {
  const { token } = await signUp(app);
  const backend = await addJob(token, "Backend", JOB_TEXT);
  const data = await addJob(token, "Data", DATA);
  await processOutboxBatch(db, handlers);
  ml.embedFails = true;
  const res = await request(app).get(`/jobs/${backend}/similar`).set(bearer(token));
  expect(res.body.mode).toBe("hybrid");
  expect(res.body.items[0].jobId).toBe(data);
});

it("similar jobs: 404 for another user's job, 400 for a bad limit", async () => {
  const a = await signUp(app);
  const b = await signUp(app);
  const jobId = await addJob(a.token, "Backend", JOB_TEXT);
  await request(app).get(`/jobs/${jobId}/similar`).set(bearer(b.token)).expect(404);
  await request(app).get(`/jobs/${jobId}/similar?limit=99`).set(bearer(a.token)).expect(400);
});

async function matchFor(token: string): Promise<string> {
  const resume = await request(app)
    .post("/resumes")
    .set(bearer(token))
    .send({ title: "CV", text: RESUME_TEXT });
  const jobId = await addJob(token, "Frontend", FRONTEND);
  const match = await request(app)
    .post("/matches")
    .set(bearer(token))
    .send({ resumeId: resume.body.id, jobId });
  expect(match.status).toBe(201);
  return match.body.id as string;
}

it("advice: retrieves notes for the gaps (hybrid), passes them to the LLM, returns citations", async () => {
  await reindexAll(db, search, ml); // loads the knowledge notes into the fake index
  const { token } = await signUp(app);
  const matchId = await matchFor(token); // resume lacks react, javascript
  const res = await request(app)
    .post(`/matches/${matchId}/advice`)
    .set(bearer(token))
    .set("X-Request-Id", "advice-1")
    .send({ question: "What should I learn first for this job?" });

  expect(res.status).toBe(200);
  expect(res.body.retrieval).toBe("hybrid");
  const call = ml.calls.find((c) => c.method === "advise")!;
  expect(call.requestId).toBe("advice-1");
  const sent = call.arg as { gaps: string[]; passages: { id: string; skill: string }[] };
  expect(sent.gaps).toEqual(expect.arrayContaining(["react", "javascript"]));
  expect(sent.passages.length).toBeGreaterThan(0);
  expect(sent.passages.length).toBeLessThanOrEqual(4);
  expect(sent.passages.some((p) => p.skill === "react")).toBe(true);
  expect(res.body.citations[0]).toMatchObject({ id: sent.passages[0]!.id });
  expect(res.body.citations[0].title).toEqual(expect.any(String));
});

it("advice: falls back to notes by skill name when search is down", async () => {
  const { token } = await signUp(app);
  const matchId = await matchFor(token);
  search.down = true;
  const res = await request(app)
    .post(`/matches/${matchId}/advice`)
    .set(bearer(token))
    .send({ question: "Where do I start?" });
  expect(res.status).toBe(200);
  expect(res.body.retrieval).toBe("skills");
  expect(res.body.citations.length).toBeGreaterThan(0);
});

it("advice: drops citations that aren't in our notes (defence in depth)", async () => {
  const { token } = await signUp(app);
  const matchId = await matchFor(token);
  ml.adviceAnswer = { answer: "Learn React.", citations: ["react-1", "invented-9"] };
  const res = await request(app)
    .post(`/matches/${matchId}/advice`)
    .set(bearer(token))
    .send({ question: "Where do I start?" });
  expect(res.body.citations.map((c: { id: string }) => c.id)).toEqual(["react-1"]);
});

it("advice: 404 for another user's match, 400 for an empty question", async () => {
  const a = await signUp(app);
  const b = await signUp(app);
  const matchId = await matchFor(a.token);
  await request(app)
    .post(`/matches/${matchId}/advice`)
    .set(bearer(b.token))
    .send({ question: "Help?" })
    .expect(404);
  await request(app)
    .post(`/matches/${matchId}/advice`)
    .set(bearer(a.token))
    .send({ question: " " })
    .expect(400);
});
