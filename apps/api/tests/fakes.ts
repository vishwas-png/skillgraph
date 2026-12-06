// fakes.ts — FakeMl: a stand-in for the ML service in API tests. Deterministic keyword matching,
// records every call (so tests can check the request id was forwarded), and can be told to fail.
import { AppError } from "../src/errors.js";
import type { BreakdownItem, MlClient, MlSkill } from "../src/services/mlClient.js";

const VOCAB: Record<string, string> = {
  python: "python",
  typescript: "typescript",
  javascript: "javascript",
  express: "express",
  fastapi: "fastapi",
  docker: "docker",
  kubernetes: "kubernetes",
  postgresql: "postgresql",
  react: "react",
  java: "java",
  go: "go",
  "rest apis": "rest api",
};

export class FakeMl implements MlClient {
  calls: { method: string; requestId: string; arg: unknown }[] = [];
  failWith: AppError | null = null; // set to make every call throw
  explainFails = false;
  onExtract: (() => void | Promise<void>) | null = null; // lets a test look at the world mid-call
  pdfText = "Jane Doe. Backend engineer: Python, Docker and PostgreSQL for 4 years in production.";

  private record(method: string, requestId: string, arg: unknown) {
    this.calls.push({ method, requestId, arg });
    if (this.failWith) throw this.failWith;
  }

  async extract(text: string, kind: "resume" | "job", requestId: string): Promise<MlSkill[]> {
    this.record("extract", requestId, { text, kind });
    await this.onExtract?.();
    const lower = text.toLowerCase();
    const niceAt = lower.search(/nice to have/);
    const out: MlSkill[] = [];
    for (const [word, name] of Object.entries(VOCAB)) {
      // String.raw: in a normal template literal "\b" is a BACKSPACE character, not a regex
      // word boundary, and nothing would ever match (LEARNING.md → Stage 2 → What broke).
      const at = lower.search(new RegExp(String.raw`\b${word}\b`));
      if (at < 0) continue;
      out.push({
        name,
        level: null,
        years: kind === "resume" && name === "python" ? 3 : null,
        required: kind === "job" ? niceAt < 0 || at < niceAt : null,
      });
    }
    return out;
  }

  async pdfToText(file: Buffer, filename: string, requestId: string): Promise<string> {
    this.record("pdfToText", requestId, { bytes: file.length, filename });
    return this.pdfText;
  }

  async explain(score: number, breakdown: BreakdownItem[], requestId: string): Promise<string> {
    this.record("explain", requestId, { score, breakdown });
    if (this.explainFails) throw new AppError(504, "ML_TIMEOUT", "timed out");
    return `Fake explanation for a score of ${Math.round(score * 100)}%.`;
  }
}
