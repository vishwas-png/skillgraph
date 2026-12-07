// mlClient.ts — the API's only way to talk to the FastAPI ML service.
// Every call has a timeout, forwards X-Request-Id, validates the response with zod (another service
// is still untrusted input), and maps failures to the API's error codes (docs/api.md).
import { z } from "zod";
import { AppError } from "../errors.js";

export type SkillLevel = "beginner" | "intermediate" | "advanced" | "expert";

export interface MlSkill {
  name: string;
  level: SkillLevel | null;
  years: number | null;
  required: boolean | null;
}

export interface BreakdownItem {
  skill: string;
  required: boolean;
  weight: number;
  match: "exact" | "related" | "missing";
  credit: number;
  via: string | null;
}

export interface MlClient {
  extract(text: string, kind: "resume" | "job", requestId: string): Promise<MlSkill[]>;
  pdfToText(file: Buffer, filename: string, requestId: string): Promise<string>;
  explain(score: number, breakdown: BreakdownItem[], requestId: string): Promise<string>;
  /** Stage 6: one L2-normalised vector per text ("query" vs "passage" matters for bge models). */
  embed(texts: string[], kind: "query" | "passage", requestId: string): Promise<number[][]>;
  /** Stage 6: RAG generation. The ML service only sees passages WE retrieved. */
  advise(input: AdviceInput, requestId: string): Promise<AdviceAnswer>;
}

export interface AdvicePassage {
  id: string;
  skill: string;
  title: string;
  text: string;
}
export interface AdviceInput {
  question: string;
  gaps: string[];
  passages: AdvicePassage[];
}
export interface AdviceAnswer {
  answer: string;
  citations: string[];
}

const skillsResponse = z.object({
  skills: z.array(
    z.object({
      name: z.string().min(1).max(100),
      level: z.enum(["beginner", "intermediate", "advanced", "expert"]).nullable(),
      years: z.number().min(0).max(60).nullable(),
      required: z.boolean().nullable(),
    }),
  ),
});
const pdfResponse = z.object({ text: z.string(), pages: z.number() });
const explainResponse = z.object({ explanation: z.string().min(1) });
const embedResponse = z.object({
  model: z.string(),
  dim: z.number().int().positive(),
  vectors: z.array(z.array(z.number())),
});
const adviceResponse = z.object({ answer: z.string().min(1), citations: z.array(z.string()) });

/** Turns an ML-service error response into the API's AppError (see docs/api.md → ML error codes). */
async function mlError(res: Response): Promise<AppError> {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
  const code = body?.error?.code;
  if (res.status === 504) return new AppError(504, "ML_TIMEOUT", "Skill extraction timed out");
  if (res.status === 502 || res.status === 503) {
    return new AppError(502, "EXTRACTION_FAILED", "The language model returned unusable output");
  }
  if (res.status === 413) return new AppError(413, "PAYLOAD_TOO_LARGE", "File too large");
  if (res.status === 415)
    return new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "File is not a readable PDF");
  if (res.status === 422 && code === "PDF_NO_TEXT") {
    return new AppError(
      422,
      "UNPROCESSABLE_DOCUMENT",
      "The PDF has no extractable text (scanned image?)",
    );
  }
  // Any other 4xx means WE sent a bad request: our bug, not the user's → 500.
  return new AppError(500, "INTERNAL", "Internal server error");
}

export class HttpMlClient implements MlClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
  ) {}

  private async call<T>(
    path: string,
    init: RequestInit,
    requestId: string,
    schema: z.ZodType<T>,
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: { ...(init.headers ?? {}), "X-Request-Id": requestId },
        // Without a timeout, a hung ML service would hold this request (and the user) forever.
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      if (err instanceof Error && err.name === "TimeoutError") {
        throw new AppError(504, "ML_TIMEOUT", "Skill extraction timed out");
      }
      // DNS failure, connection refused, reset: the service isn't reachable.
      throw new AppError(503, "ML_UNAVAILABLE", "Skill extraction service is unavailable");
    }
    if (!res.ok) throw await mlError(res);
    const parsed = schema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      throw new AppError(
        502,
        "EXTRACTION_FAILED",
        "Skill extraction service sent an invalid response",
      );
    }
    return parsed.data;
  }

  async extract(text: string, kind: "resume" | "job", requestId: string): Promise<MlSkill[]> {
    const body = await this.call(
      "/extract",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, kind }),
      },
      requestId,
      skillsResponse,
    );
    return body.skills;
  }

  async pdfToText(file: Buffer, filename: string, requestId: string): Promise<string> {
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(file)], { type: "application/pdf" }), filename);
    const body = await this.call(
      "/extract/pdf",
      { method: "POST", body: form },
      requestId,
      pdfResponse,
    );
    return body.text;
  }

  async explain(score: number, breakdown: BreakdownItem[], requestId: string): Promise<string> {
    const body = await this.call(
      "/explain",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ score, breakdown }),
      },
      requestId,
      explainResponse,
    );
    return body.explanation;
  }

  async embed(texts: string[], kind: "query" | "passage", requestId: string): Promise<number[][]> {
    const body = await this.call(
      "/embed",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ texts, kind }),
      },
      requestId,
      embedResponse,
    );
    if (body.vectors.length !== texts.length) {
      throw new AppError(
        502,
        "EXTRACTION_FAILED",
        "Embedding service returned the wrong number of vectors",
      );
    }
    return body.vectors;
  }

  async advise(input: AdviceInput, requestId: string): Promise<AdviceAnswer> {
    return this.call(
      "/advise",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
      requestId,
      adviceResponse,
    );
  }
}
