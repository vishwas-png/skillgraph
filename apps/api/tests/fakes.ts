// fakes.ts — FakeMl: a stand-in for the ML service in API tests. Deterministic keyword matching,
// records every call (so tests can check the request id was forwarded), and can be told to fail.
import { AppError } from "../src/errors.js";
import type { GraphClient, GraphSkill } from "../src/graph/graph.js";
import type { RelatedHit } from "../src/scoring/computeMatchScore.js";
import type { JobDoc, KnowledgeDoc, RankedLists, SearchClient } from "../src/search/search.js";
import type {
  AdviceAnswer,
  AdviceInput,
  BreakdownItem,
  MlClient,
  MlSkill,
} from "../src/services/mlClient.js";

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

  embedFails = false;
  async embed(texts: string[], kind: "query" | "passage", requestId: string): Promise<number[][]> {
    this.record("embed", requestId, { texts, kind });
    if (this.embedFails) throw new AppError(503, "ML_UNAVAILABLE", "down");
    return texts.map(fakeVector);
  }

  adviceAnswer: AdviceAnswer | null = null; // null = cite every passage given
  async advise(input: AdviceInput, requestId: string): Promise<AdviceAnswer> {
    this.record("advise", requestId, input);
    return (
      this.adviceAnswer ?? {
        answer: `Fake advice using ${input.passages.length} notes.`,
        citations: input.passages.map((p) => p.id),
      }
    );
  }
}

/** Bag-of-words vector over 16 buckets (word length mod 16), L2-normalised. Crude, but texts
 *  that share words get closer vectors, which is all the search tests need. */
export function fakeVector(text: string): number[] {
  const v = new Array<number>(16).fill(0);
  for (const w of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    let h = 0;
    for (const c of w) h = (h * 31 + c.charCodeAt(0)) % 16;
    v[h]! += 1;
  }
  const norm = Math.hypot(...v) || 1;
  return v.map((x) => x / norm);
}

const words = (t: string) => new Set(t.toLowerCase().match(/[a-z0-9]+/g) ?? []);
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * (b[i] ?? 0), 0);

/** FakeSearch: an in-memory SearchClient. Keyword list = word overlap, vector list = dot
 *  product, both filtered by user like the real queries. `down = true` makes every call throw. */
export class FakeSearch implements SearchClient {
  down = false;
  jobs = new Map<string, JobDoc>();
  notes = new Map<string, KnowledgeDoc>();

  private check() {
    if (this.down) throw new Error("search down (fake)");
  }
  async ensureIndices() {
    this.check();
  }
  async indexJob(doc: JobDoc) {
    this.check();
    this.jobs.set(doc.jobId, doc);
  }
  async deleteJob(jobId: string) {
    this.check();
    this.jobs.delete(jobId);
  }
  async indexKnowledge(docs: KnowledgeDoc[]) {
    this.check();
    for (const d of docs) this.notes.set(d.id, d);
  }
  private rank<T>(
    items: [string, T][],
    kw: (t: T) => number,
    vec: (t: T) => number | null,
    size: number,
  ): RankedLists {
    const keyword = items
      .map(([id, t]) => ({ id, s: kw(t) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s || a.id.localeCompare(b.id))
      .slice(0, size)
      .map((x) => x.id);
    const vector = items
      .flatMap(([id, t]) => {
        const s = vec(t);
        return s === null ? [] : [{ id, s }];
      })
      .sort((a, b) => b.s - a.s || a.id.localeCompare(b.id))
      .slice(0, size)
      .map((x) => x.id);
    return { keyword, vector };
  }
  async similarJobs(q: {
    userId: string;
    text: string;
    vector: number[] | null;
    excludeId: string;
    size: number;
  }) {
    this.check();
    const qw = words(q.text);
    const mine = [...this.jobs].filter(([id, d]) => d.userId === q.userId && id !== q.excludeId);
    return this.rank(
      mine,
      (d) => overlap(qw, words(`${d.title} ${d.skills.join(" ")} ${d.description}`)),
      (d) => (q.vector && d.vector ? dot(q.vector, d.vector) : null),
      q.size,
    );
  }
  async knowledge(q: { text: string; vector: number[] | null; skills: string[]; size: number }) {
    this.check();
    const qw = words(q.text);
    return this.rank(
      [...this.notes],
      (d) => overlap(qw, words(`${d.title} ${d.text}`)) + (q.skills.includes(d.skill) ? 3 : 0),
      (d) => (q.vector && d.vector ? dot(q.vector, d.vector) : null),
      q.size,
    );
  }
}

/**
 * FakeGraph: an in-memory GraphClient. `related` holds undirected edges; relatedForMissing walks
 * 1..2 hops and multiplies weights, like the Cypher query. `down = true` makes every call throw,
 * to test graceful degradation without stopping a real Neo4j.
 */
export class FakeGraph implements GraphClient {
  down = false;
  related: { a: string; b: string; weight: number }[] = [];
  candidates = new Map<string, GraphSkill[]>();
  jobs = new Map<string, GraphSkill[]>();
  failUpserts = 0; // the next N upserts throw (to test outbox retries)

  private check() {
    if (this.down) throw new Error("Neo4j unavailable (fake)");
  }
  private neighbours(name: string) {
    return this.related.flatMap((e) =>
      e.a === name ? [{ to: e.b, w: e.weight }] : e.b === name ? [{ to: e.a, w: e.weight }] : [],
    );
  }
  async relatedForMissing(have: string[], missing: string[]): Promise<RelatedHit[]> {
    this.check();
    const out = new Map<string, RelatedHit>();
    for (const m of missing) {
      for (const one of this.neighbours(m)) {
        const paths = [
          { via: one.to, w: one.w },
          ...this.neighbours(one.to).map((two) => ({ via: two.to, w: one.w * two.w })),
        ];
        for (const p of paths) {
          if (p.via === m || !have.includes(p.via)) continue;
          const key = `${m}|${p.via}`;
          if ((out.get(key)?.weight ?? -1) < p.w)
            out.set(key, { missing: m, via: p.via, weight: p.w });
        }
      }
    }
    return [...out.values()];
  }
  private upsert(map: Map<string, GraphSkill[]>, id: string, skills: GraphSkill[]) {
    this.check();
    if (this.failUpserts > 0) {
      this.failUpserts--;
      throw new Error("upsert failed (fake)");
    }
    map.set(id, skills);
  }
  async upsertCandidate(id: string, skills: GraphSkill[]) {
    this.upsert(this.candidates, id, skills);
  }
  async deleteCandidate(id: string) {
    this.check();
    this.candidates.delete(id);
  }
  async upsertJob(id: string, skills: GraphSkill[]) {
    this.upsert(this.jobs, id, skills);
  }
  async deleteJob(id: string) {
    this.check();
    this.jobs.delete(id);
  }
  async topJobsForResume(resumeId: string, jobIds: string[], limit: number) {
    this.check();
    const have = new Set((this.candidates.get(resumeId) ?? []).map((s) => s.name));
    return jobIds
      .map((jobId) => ({
        jobId,
        shared: (this.jobs.get(jobId) ?? []).filter((s) => have.has(s.name)).length,
      }))
      .filter((j) => j.shared > 0)
      .sort((a, b) => b.shared - a.shared || a.jobId.localeCompare(b.jobId))
      .slice(0, limit);
  }
  async close() {}
}
