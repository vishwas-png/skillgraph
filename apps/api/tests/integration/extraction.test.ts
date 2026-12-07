// extraction.test.ts — Stage 2 flow through the API: text/PDF/.txt in → ML extraction → skills saved
// in one transaction with an outbox row. And: when the ML service fails, NOTHING is saved.
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { AppError } from "../../src/errors.js";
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
const app = createApp({ config: testConfig(), db, ml, graph: new FakeGraph(), search: null });

beforeEach(async () => {
  await resetDb(db);
  ml.calls = [];
  ml.failWith = null;
  ml.onExtract = null;
});
afterAll(() => db.end());

const count = async (table: string) =>
  Number((await db.query(`SELECT count(*) FROM ${table}`)).rows[0].count);

describe("resume extraction", () => {
  it("extracts skills from JSON text, saves them, and forwards the request id", async () => {
    const { token } = await signUp(app);
    const res = await request(app)
      .post("/resumes")
      .set(bearer(token))
      .set("X-Request-Id", "trace-me-123")
      .send({ title: "CV", text: RESUME_TEXT });
    expect(res.status).toBe(201);
    expect(res.body.skills).toContainEqual({ name: "python", level: null, years: 3 });

    const { rows } = await db.query(
      `SELECT s.name, rs.years::float AS years FROM resume_skills rs JOIN skills s ON s.id = rs.skill_id
        WHERE rs.resume_id = $1 ORDER BY s.name`,
      [res.body.id],
    );
    expect(rows.map((r) => r.name)).toEqual(res.body.skills.map((s: { name: string }) => s.name));
    expect(ml.calls[0]).toMatchObject({ method: "extract", requestId: "trace-me-123" });
    expect(await count("graph_outbox")).toBe(1);
  });

  it("accepts a PDF upload: ML turns it into text, then extracts", async () => {
    const { token } = await signUp(app);
    const res = await request(app)
      .post("/resumes")
      .set(bearer(token))
      .field("title", "PDF CV")
      .attach("file", Buffer.from("%PDF-1.4 fake"), {
        filename: "cv.pdf",
        contentType: "application/pdf",
      });
    expect(res.status).toBe(201);
    expect(res.body.source).toBe("pdf");
    expect(ml.calls.map((c) => c.method)).toEqual(["pdfToText", "extract"]);
    const saved = await request(app).get(`/resumes/${res.body.id}`).set(bearer(token));
    expect(saved.body.rawText).toBe(ml.pdfText);
  });

  it("accepts a .txt upload without calling the PDF endpoint", async () => {
    const { token } = await signUp(app);
    const res = await request(app)
      .post("/resumes")
      .set(bearer(token))
      .field("title", "TXT CV")
      .attach("file", Buffer.from(RESUME_TEXT), { filename: "cv.txt", contentType: "text/plain" });
    expect(res.status).toBe(201);
    expect(res.body.source).toBe("text");
    expect(ml.calls.map((c) => c.method)).toEqual(["extract"]);
  });

  it("rejects other file types with 415 and files over 2 MB with 413", async () => {
    const { token } = await signUp(app);
    const png = await request(app)
      .post("/resumes")
      .set(bearer(token))
      .field("title", "img")
      .attach("file", Buffer.from("x"), { filename: "cv.png", contentType: "image/png" });
    expect(png.status).toBe(415);
    const huge = await request(app)
      .post("/resumes")
      .set(bearer(token))
      .field("title", "big")
      .attach("file", Buffer.alloc(2 * 1024 * 1024 + 1, 97), {
        filename: "cv.txt",
        contentType: "text/plain",
      });
    expect(huge.status).toBe(413);
    expect(ml.calls).toEqual([]);
  });

  it.each([
    [new AppError(502, "EXTRACTION_FAILED", "bad output"), 502],
    [new AppError(503, "ML_UNAVAILABLE", "down"), 503],
    [new AppError(504, "ML_TIMEOUT", "slow"), 504],
  ])("ML failure %#: returns its status and saves NOTHING", async (err, status) => {
    const { token } = await signUp(app);
    ml.failWith = err;
    const res = await request(app)
      .post("/resumes")
      .set(bearer(token))
      .send({ title: "CV", text: RESUME_TEXT });
    expect(res.status).toBe(status);
    expect(res.body.error.code).toBe(err.code);
    // The LLM ran BEFORE the transaction, so there's no half-saved resume and no outbox row.
    expect(await count("resumes")).toBe(0);
    expect(await count("graph_outbox")).toBe(0);
  });
});

it("holds NO database connection while the LLM is running (extraction happens before the transaction)", async () => {
  const { token } = await signUp(app);
  let checkedOutDuringExtract = -1;
  ml.onExtract = () => {
    // pg.Pool: totalCount = open connections, idleCount = ones sitting in the pool.
    // A transaction in progress would hold one connection out of the pool.
    checkedOutDuringExtract = db.totalCount - db.idleCount;
  };
  const res = await request(app)
    .post("/resumes")
    .set(bearer(token))
    .send({ title: "CV", text: RESUME_TEXT });
  expect(res.status).toBe(201);
  expect(checkedOutDuringExtract).toBe(0);
});

describe("job extraction", () => {
  it("saves required vs nice-to-have, and shares skill rows with resumes", async () => {
    const { token } = await signUp(app);
    await request(app).post("/resumes").set(bearer(token)).send({ title: "CV", text: RESUME_TEXT });
    const res = await request(app)
      .post("/jobs")
      .set(bearer(token))
      .send({ title: "Backend", description: JOB_TEXT });
    expect(res.status).toBe(201);
    const flags = Object.fromEntries(
      res.body.skills.map((s: { name: string; required: boolean }) => [s.name, s.required]),
    );
    expect(flags).toMatchObject({
      python: true,
      postgresql: true,
      docker: true,
      kubernetes: false,
      react: false,
    });
    // "python" exists once in skills even though both the resume and the job use it.
    expect(
      Number((await db.query("SELECT count(*) FROM skills WHERE name = 'python'")).rows[0].count),
    ).toBe(1);
  });
});
