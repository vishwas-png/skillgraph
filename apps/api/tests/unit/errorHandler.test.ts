// errorHandler.test.ts — every error leaves in the same shape, and a crash never leaks a stack trace.
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { AppError } from "../../src/errors.js";
import { errorHandler, notFoundHandler } from "../../src/middleware/errorHandler.js";
import { requestId } from "../../src/middleware/requestId.js";

function appThatThrows(err: unknown) {
  const app = express();
  app.use(requestId);
  app.use(express.json({ limit: "10b" }));
  app.get("/boom", () => {
    throw err;
  });
  app.post("/echo", (req, res) => res.json(req.body));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

describe("errorHandler", () => {
  it("sends an AppError's status, code, message and details", async () => {
    const res = await request(appThatThrows(new AppError(409, "EMAIL_TAKEN", "taken", [1]))).get(
      "/boom",
    );
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: { code: "EMAIL_TAKEN", message: "taken", details: [1] } });
  });

  it("turns an unexpected error into a generic 500 with no stack trace", async () => {
    const res = await request(appThatThrows(new Error("secret internal detail"))).get("/boom");
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe("INTERNAL");
    expect(JSON.stringify(res.body)).not.toContain("secret internal detail");
    expect(JSON.stringify(res.body)).not.toContain("at ");
    expect(res.body.error.details.requestId).toBe(res.headers["x-request-id"]);
  });

  it("maps malformed JSON to 400 and an oversized body to 413", async () => {
    const app = appThatThrows(null);
    const bad = await request(app)
      .post("/echo")
      .set("Content-Type", "application/json")
      .send("{oops");
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");
    const big = await request(app)
      .post("/echo")
      .send({ a: "x".repeat(100) });
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  it("answers unknown routes with 404 in the same shape", async () => {
    const res = await request(appThatThrows(null)).get("/nope");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("NOT_FOUND");
  });

  it("reuses a safe incoming X-Request-Id and replaces an unsafe one", async () => {
    const app = appThatThrows(null);
    const kept = await request(app).get("/nope").set("X-Request-Id", "abc-123");
    expect(kept.headers["x-request-id"]).toBe("abc-123");
    const replaced = await request(app).get("/nope").set("X-Request-Id", 'bad id {"INJECTED":1}');
    expect(replaced.headers["x-request-id"]).not.toContain("INJECTED");
  });
});
