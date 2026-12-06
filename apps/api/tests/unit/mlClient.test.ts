// mlClient.test.ts — HttpMlClient against a tiny local HTTP server: request id forwarding,
// response validation, and the error mapping (timeout → 504, down → 503, bad output → 502).
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppError } from "../../src/errors.js";
import { HttpMlClient } from "../../src/services/mlClient.js";

let server: http.Server;
let baseUrl = "";
let nextResponse: { status: number; body: unknown; delayMs?: number } = { status: 200, body: {} };
let lastHeaders: http.IncomingHttpHeaders = {};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    lastHeaders = req.headers;
    req.resume();
    req.on("end", () => {
      setTimeout(() => {
        res.writeHead(nextResponse.status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(nextResponse.body));
      }, nextResponse.delayMs ?? 0);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => server.close(r)));

async function expectAppError(p: Promise<unknown>, status: number, code: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).status).toBe(status);
  expect((err as AppError).code).toBe(code);
}

describe("HttpMlClient", () => {
  const client = () => new HttpMlClient(baseUrl, 300);

  it("returns skills and forwards X-Request-Id", async () => {
    nextResponse = {
      status: 200,
      body: { skills: [{ name: "python", level: null, years: 2, required: null }] },
    };
    const skills = await client().extract("text", "resume", "rid-42");
    expect(skills[0]!.name).toBe("python");
    expect(lastHeaders["x-request-id"]).toBe("rid-42");
  });

  it("times out → 504 ML_TIMEOUT", async () => {
    nextResponse = { status: 200, body: { skills: [] }, delayMs: 1_000 };
    await expectAppError(client().extract("t", "resume", "r"), 504, "ML_TIMEOUT");
  });

  it("connection refused → 503 ML_UNAVAILABLE", async () => {
    const dead = new HttpMlClient("http://127.0.0.1:1", 1_000);
    await expectAppError(dead.extract("t", "resume", "r"), 503, "ML_UNAVAILABLE");
  });

  it("ML 502 (invalid LLM output after retries) → 502 EXTRACTION_FAILED", async () => {
    nextResponse = { status: 502, body: { error: { code: "LLM_INVALID_OUTPUT" } } };
    await expectAppError(client().extract("t", "resume", "r"), 502, "EXTRACTION_FAILED");
  });

  it("a 200 with the wrong shape is still rejected → 502", async () => {
    nextResponse = { status: 200, body: { skills: [{ name: 42 }] } };
    await expectAppError(client().extract("t", "resume", "r"), 502, "EXTRACTION_FAILED");
  });

  it("PDF with no text → 422 UNPROCESSABLE_DOCUMENT; unexpected 4xx → 500 (our bug)", async () => {
    nextResponse = { status: 422, body: { error: { code: "PDF_NO_TEXT" } } };
    await expectAppError(
      client().pdfToText(Buffer.from("%PDF"), "a.pdf", "r"),
      422,
      "UNPROCESSABLE_DOCUMENT",
    );
    nextResponse = { status: 422, body: { detail: [] } };
    await expectAppError(client().extract("t", "resume", "r"), 500, "INTERNAL");
  });
});
