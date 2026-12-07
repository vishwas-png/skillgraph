// matches.test.ts — the full match flow against real Postgres, with fake ML and fake graph:
// score + breakdown, both graceful-degradation paths, ownership (no IDOR), history, top jobs.
import request from "supertest";
import { afterAll, beforeEach, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { processOutboxBatch } from "../../src/worker/outbox.js";
import { FakeGraph, FakeMl } from "../fakes.js";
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
const app = createApp({ config: testConfig(), db, ml, graph, search: null });

beforeEach(async () => {
  await resetDb(db);
  ml.calls = [];
  ml.explainFails = false;
  graph.down = false;
  // react is the only skill the candidate lacks; typescript (which they have) is related to it.
  graph.related = [{ a: "react", b: "typescript", weight: 0.5 }];
});
afterAll(() => db.end());

/** A user with one resume and one job. Fake extraction (tests/fakes.ts VOCAB):
 *  resume: python, typescript, express, fastapi, docker, kubernetes, postgresql, rest api
 *  job:    required python, postgresql, docker · nice-to-have kubernetes, react, rest api */
async function setup() {
  const user = await signUp(app);
  const resume = await request(app)
    .post("/resumes")
    .set(bearer(user.token))
    .send({ title: "CV", text: RESUME_TEXT });
  const job = await request(app)
    .post("/jobs")
    .set(bearer(user.token))
    .send({ title: "Backend", description: JOB_TEXT });
  expect([resume.status, job.status]).toEqual([201, 201]);
  return { ...user, resumeId: resume.body.id as string, jobId: job.body.id as string };
}

it("scores a match: exact + related credit, missing list, explanation, saved snapshot", async () => {
  const { token, resumeId, jobId } = await setup();
  const res = await request(app)
    .post("/matches")
    .set(bearer(token))
    .set("X-Request-Id", "match-1")
    .send({ resumeId, jobId });

  expect(res.status).toBe(201);
  // 3 required exact (2 each) + kubernetes, rest api exact (1 each) + react via typescript 0.5
  // = (6 + 2 + 0.5) / 9 = 0.9444
  expect(res.body.score).toBe(0.9444);
  expect(res.body.graphAvailable).toBe(true);
  expect(res.body.missing).toEqual([]);
  expect(res.body.relatedYouHave).toEqual([{ missing: "react", via: "typescript", credit: 0.5 }]);
  expect(res.body.breakdown[0]).toMatchObject({ skill: "react", match: "related" }); // biggest gap first
  expect(res.body.explanation).toBe("Fake explanation for a score of 94%.");
  // the explanation call got the FIXED score and the request id
  const explain = ml.calls.find((c) => c.method === "explain")!;
  expect(explain.requestId).toBe("match-1");
  expect((explain.arg as { score: number }).score).toBe(0.9444);

  const saved = await request(app).get(`/matches/${res.body.id}`).set(bearer(token));
  expect(saved.status).toBe(200);
  expect(saved.body).toEqual(res.body);
});

it("Neo4j down → still 201, exact matches only, graphAvailable: false", async () => {
  const { token, resumeId, jobId } = await setup();
  graph.down = true;
  const res = await request(app).post("/matches").set(bearer(token)).send({ resumeId, jobId });
  expect(res.status).toBe(201);
  expect(res.body.graphAvailable).toBe(false);
  expect(res.body.missing).toEqual(["react"]);
  expect(res.body.score).toBe(0.8889); // 8 / 9
});

it("explanation fails → match is saved with explanation: null", async () => {
  const { token, resumeId, jobId } = await setup();
  ml.explainFails = true;
  const res = await request(app).post("/matches").set(bearer(token)).send({ resumeId, jobId });
  expect(res.status).toBe(201);
  expect(res.body.explanation).toBeNull();
  expect(res.body.score).toBe(0.9444);
});

it("another user's resume or job → 404, never a match (no IDOR)", async () => {
  const alice = await setup();
  const bob = await setup();
  const mixed = [
    { resumeId: alice.resumeId, jobId: bob.jobId },
    { resumeId: bob.resumeId, jobId: alice.jobId },
  ];
  for (const body of mixed) {
    const res = await request(app).post("/matches").set(bearer(alice.token)).send(body);
    expect(res.status).toBe(404);
  }
  const { rows } = await db.query("SELECT count(*)::int AS n FROM match_results");
  expect(rows[0].n).toBe(0);
});

it("validates input: non-UUID → 400, no token → 401", async () => {
  const { token, jobId } = await setup();
  const bad = await request(app)
    .post("/matches")
    .set(bearer(token))
    .send({ resumeId: "1 OR 1=1", jobId });
  expect(bad.status).toBe(400);
  expect(bad.body.error.code).toBe("VALIDATION_ERROR");
  expect((await request(app).post("/matches").send({})).status).toBe(401);
});

it("history: newest first, only mine; reading someone else's match → 404", async () => {
  const alice = await setup();
  const bob = await setup();
  const first = await request(app).post("/matches").set(bearer(alice.token)).send(alice);
  const second = await request(app).post("/matches").set(bearer(alice.token)).send(alice);
  await request(app).post("/matches").set(bearer(bob.token)).send(bob);

  const list = await request(app).get("/matches").set(bearer(alice.token));
  expect(list.status).toBe(200);
  expect(list.body.items.map((m: { id: string }) => m.id)).toEqual([second.body.id, first.body.id]);
  expect(list.body.items[0]).toMatchObject({
    resumeTitle: "CV",
    jobTitle: "Backend",
    score: 0.9444,
  });

  expect((await request(app).get(`/matches/${first.body.id}`).set(bearer(bob.token))).status).toBe(
    404,
  );
});

it("top jobs for a resume: ranked by the real score, with a Postgres fallback when Neo4j is down", async () => {
  const user = await setup(); // "Backend" job: 0.9444
  const other = await request(app).post("/jobs").set(bearer(user.token)).send({
    title: "Frontend",
    description:
      "Required: React and JavaScript. Nice to have: TypeScript and Docker for local dev.",
  });
  expect(other.status).toBe(201);
  await processOutboxBatch(db, { graph }); // sync resume + both jobs into the (fake) graph

  const top = await request(app)
    .get(`/resumes/${user.resumeId}/top-jobs?limit=5`)
    .set(bearer(user.token));
  expect(top.status).toBe(200);
  expect(top.body.graphAvailable).toBe(true);
  expect(top.body.items.map((j: { title: string }) => j.title)).toEqual(["Backend", "Frontend"]);
  expect(top.body.items[0].score).toBe(0.9444);

  graph.down = true;
  const fallback = await request(app)
    .get(`/resumes/${user.resumeId}/top-jobs`)
    .set(bearer(user.token));
  expect(fallback.status).toBe(200);
  expect(fallback.body.graphAvailable).toBe(false);
  expect(fallback.body.items.map((j: { title: string }) => j.title)).toEqual([
    "Backend",
    "Frontend",
  ]);
});
