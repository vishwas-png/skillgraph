// resumes.test.ts — resume + job CRUD, user scoping (IDOR), validation and outbox rows.
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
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
const app = createApp({
  config: testConfig(),
  db,
  ml: new FakeMl(),
  graph: new FakeGraph(),
  search: null,
});

beforeEach(() => resetDb(db));
afterAll(() => db.end());

const createResume = (token: string, title = "Backend CV") =>
  request(app).post("/resumes").set(bearer(token)).send({ title, text: RESUME_TEXT });

describe("/resumes", () => {
  it("creates, lists (newest first), reads and deletes a resume", async () => {
    const { token } = await signUp(app);
    const first = await createResume(token, "first");
    const second = await createResume(token, "second");
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ title: "first", source: "text" });
    expect(first.body.skills.map((s: { name: string }) => s.name)).toContain("python");

    const list = await request(app).get("/resumes").set(bearer(token));
    expect(list.status).toBe(200);
    expect(list.body.items.map((r: { title: string }) => r.title)).toEqual(["second", "first"]);
    expect(list.body).toMatchObject({ limit: 20, offset: 0 });

    const one = await request(app).get(`/resumes/${first.body.id}`).set(bearer(token));
    expect(one.status).toBe(200);
    expect(one.body.rawText).toBe(RESUME_TEXT);

    expect(
      (await request(app).delete(`/resumes/${second.body.id}`).set(bearer(token))).status,
    ).toBe(204);
    expect((await request(app).get(`/resumes/${second.body.id}`).set(bearer(token))).status).toBe(
      404,
    );
  });

  it("returns 404 (not 403) for another user's resume, on read AND delete", async () => {
    const alice = await signUp(app);
    const bob = await signUp(app);
    const { body } = await createResume(alice.token);

    const read = await request(app).get(`/resumes/${body.id}`).set(bearer(bob.token));
    const del = await request(app).delete(`/resumes/${body.id}`).set(bearer(bob.token));
    expect(read.status).toBe(404);
    expect(del.status).toBe(404);
    // ...and Bob's list doesn't include it, while Alice's resume still exists.
    expect((await request(app).get("/resumes").set(bearer(bob.token))).body.items).toEqual([]);
    expect((await request(app).get(`/resumes/${body.id}`).set(bearer(alice.token))).status).toBe(
      200,
    );
  });

  it("rejects a non-UUID id with 400 before touching the database", async () => {
    const { token } = await signUp(app);
    const res = await request(app).get("/resumes/123").set(bearer(token));
    expect(res.status).toBe(400);
    expect(res.body.error.details[0].path).toBe("id");
  });

  it("validates body and pagination", async () => {
    const { token } = await signUp(app);
    const short = await request(app)
      .post("/resumes")
      .set(bearer(token))
      .send({ title: "x", text: "too short" });
    expect(short.status).toBe(400);
    const badPage = await request(app).get("/resumes?limit=1000").set(bearer(token));
    expect(badPage.status).toBe(400);
  });

  it("paginates with limit/offset", async () => {
    const { token } = await signUp(app);
    for (const t of ["a", "b", "c"]) await createResume(token, t);
    const page = await request(app).get("/resumes?limit=2&offset=1").set(bearer(token));
    expect(page.body.items.map((r: { title: string }) => r.title)).toEqual(["b", "a"]);
  });

  it("writes a graph_outbox row on create AND on delete (same transaction)", async () => {
    const { token } = await signUp(app);
    const { body } = await createResume(token);
    await request(app).delete(`/resumes/${body.id}`).set(bearer(token));
    const { rows } = await db.query(
      "SELECT entity, entity_id, status FROM graph_outbox ORDER BY id",
    );
    expect(rows).toEqual([
      { entity: "resume", entity_id: body.id, status: "pending" },
      { entity: "resume", entity_id: body.id, status: "pending" },
    ]);
  });

  it("requires auth", async () => {
    expect((await request(app).get("/resumes")).status).toBe(401);
  });
});

describe("/jobs", () => {
  it("creates, reads, lists and deletes a job, scoped by user", async () => {
    const alice = await signUp(app);
    const bob = await signUp(app);
    const created = await request(app)
      .post("/jobs")
      .set(bearer(alice.token))
      .send({ title: "Backend Engineer", company: "Acme", description: JOB_TEXT });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      title: "Backend Engineer",
      company: "Acme",
      category: null,
    });

    const id = created.body.id;
    expect((await request(app).get(`/jobs/${id}`).set(bearer(alice.token))).body.description).toBe(
      JOB_TEXT,
    );
    expect((await request(app).get(`/jobs/${id}`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).get("/jobs").set(bearer(alice.token))).body.items).toHaveLength(1);
    expect((await request(app).delete(`/jobs/${id}`).set(bearer(bob.token))).status).toBe(404);
    expect((await request(app).delete(`/jobs/${id}`).set(bearer(alice.token))).status).toBe(204);
  });
});
