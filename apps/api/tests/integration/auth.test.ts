// auth.test.ts — register/login/me against the real test database.
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app.js";
import { FakeGraph, FakeMl } from "../fakes.js";
import { bearer, resetDb, signUp, testConfig, testPool } from "../helpers.js";

const config = testConfig();
const db = testPool();
const app = createApp({ config, db, ml: new FakeMl(), graph: new FakeGraph(), search: null });

beforeEach(() => resetDb(db));
afterAll(() => db.end());

describe("POST /auth/register", () => {
  it("creates a user, stores a bcrypt hash (not the password), returns a working token", async () => {
    const res = await request(app)
      .post("/auth/register")
      .send({ email: "  Shrey@Example.COM ", password: "correct horse battery" });
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe("shrey@example.com"); // trimmed + lowercased
    expect(res.body.user).not.toHaveProperty("password_hash");

    const { rows } = await db.query("SELECT password_hash FROM users");
    expect(rows[0].password_hash).toMatch(/^\$2[aby]\$04\$/); // bcrypt, cost 4 in tests
    expect(rows[0].password_hash).not.toContain("correct horse");

    const me = await request(app).get("/me").set(bearer(res.body.token));
    expect(me.status).toBe(200);
    expect(me.body.email).toBe("shrey@example.com");
  });

  it("returns 409 EMAIL_TAKEN for a duplicate email, whatever its case", async () => {
    await signUp(app, "dup@example.com");
    const res = await request(app)
      .post("/auth/register")
      .send({ email: "DUP@example.com", password: "another password" });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("EMAIL_TAKEN");
  });

  it("lets exactly one of two simultaneous registrations win (unique constraint, no race)", async () => {
    const send = () =>
      request(app)
        .post("/auth/register")
        .send({ email: "race@example.com", password: "password123" });
    const statuses = (await Promise.all([send(), send(), send()])).map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409, 409]);
  });

  it("validates input with details per field", async () => {
    const res = await request(app)
      .post("/auth/register")
      .send({ email: "nope", password: "short" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    const paths = res.body.error.details.map((d: { path: string }) => d.path).sort();
    expect(paths).toEqual(["email", "password"]);
  });

  it("rejects passwords over bcrypt's 72-byte limit", async () => {
    const res = await request(app)
      .post("/auth/register")
      .send({ email: "long@example.com", password: "é".repeat(37) }); // 37 chars but 74 bytes
    expect(res.status).toBe(400);
  });
});

describe("POST /auth/login", () => {
  it("logs in with the right password", async () => {
    await signUp(app, "login@example.com");
    const res = await request(app)
      .post("/auth/login")
      .send({ email: "LOGIN@example.com", password: "correct horse battery" });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe("string");
  });

  it("gives the SAME 401 for a wrong password and an unknown email (no user enumeration)", async () => {
    await signUp(app, "known@example.com");
    const wrongPw = await request(app)
      .post("/auth/login")
      .send({ email: "known@example.com", password: "wrong password" });
    const noUser = await request(app)
      .post("/auth/login")
      .send({ email: "ghost@example.com", password: "wrong password" });
    expect(wrongPw.status).toBe(401);
    expect(noUser.status).toBe(401);
    expect(wrongPw.body).toEqual(noUser.body);
  });
});

describe("requireAuth", () => {
  it("401 'Missing bearer token' without a header", async () => {
    const res = await request(app).get("/me");
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe("Missing bearer token");
  });

  it("401 'Token expired' for an expired token, 'Invalid token' for a forged one", async () => {
    const { userId } = await signUp(app);
    const expired = jwt.sign(
      { sub: userId, exp: Math.floor(Date.now() / 1000) - 5 },
      config.JWT_SECRET,
    );
    const forged = jwt.sign({ sub: userId }, "some-other-secret-that-is-long-enough!!");
    expect((await request(app).get("/me").set(bearer(expired))).body.error.message).toBe(
      "Token expired",
    );
    expect((await request(app).get("/me").set(bearer(forged))).body.error.message).toBe(
      "Invalid token",
    );
  });

  it("401 for a valid token whose user was deleted", async () => {
    const { token } = await signUp(app);
    await db.query("DELETE FROM users");
    expect((await request(app).get("/me").set(bearer(token))).status).toBe(401);
  });
});

describe("GET /health", () => {
  it("reports the database as ok", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok", db: "ok" });
  });
});
