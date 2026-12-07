// elastic.ts — SearchClient over Elasticsearch's REST API with plain fetch (no SDK: every request
// below is visible and explainable). Every call has a timeout and throws SearchUnavailableError on
// any failure, so callers can fall back.
import type { JobDoc, KnowledgeDoc, RankedLists, SearchClient } from "./search.js";

// Index names = prefix + "-jobs" / "-knowledge". The prefix lets tests use throwaway indices.
export const DEFAULT_PREFIX = "skillgraph";
const DIMS = 384; // bge-small-en-v1.5 (and the fake embedder) output size

export class SearchUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SearchUnavailableError";
  }
}

/** The few parts of ES responses we read (search hits, bulk errors). */
type EsResponse = { hits?: { hits?: { _id: string }[] }; errors?: boolean } | null;

const vectorField = { type: "dense_vector", dims: DIMS, index: true, similarity: "cosine" };

const MAPPINGS = {
  jobs: {
    properties: {
      user_id: { type: "keyword" }, // exact-match filter: a user only ever sees their own jobs
      title: { type: "text" },
      description: { type: "text" },
      skills: { type: "text" }, // text, so "rest api" matches the words "REST" and "API"
      vector: vectorField,
    },
  },
  knowledge: {
    properties: {
      skill: { type: "keyword" },
      title: { type: "text" },
      text: { type: "text" },
      vector: vectorField,
    },
  },
};

export class EsSearch implements SearchClient {
  private readonly jobsIndex: string;
  private readonly knowledgeIndex: string;

  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 3_000,
    prefix = DEFAULT_PREFIX,
  ) {
    this.jobsIndex = `${prefix}-jobs`;
    this.knowledgeIndex = `${prefix}-knowledge`;
  }

  private async req(
    method: string,
    path: string,
    body?: unknown,
    ndjson = false,
  ): Promise<EsResponse> {
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { "Content-Type": ndjson ? "application/x-ndjson" : "application/json" },
        body: body === undefined ? undefined : ndjson ? (body as string) : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new SearchUnavailableError(
        `Elasticsearch unreachable: ${err instanceof Error ? err.message : err}`,
      );
    }
    const json = (await res.json().catch(() => null)) as EsResponse;
    if (!res.ok && !(method === "DELETE" && res.status === 404)) {
      throw new SearchUnavailableError(
        `Elasticsearch ${res.status}: ${JSON.stringify(json).slice(0, 300)}`,
      );
    }
    return json;
  }

  async ensureIndices(): Promise<void> {
    for (const [index, mappings] of [
      [this.jobsIndex, MAPPINGS.jobs],
      [this.knowledgeIndex, MAPPINGS.knowledge],
    ] as const) {
      const exists = await fetch(`${this.baseUrl}/${index}`, {
        method: "HEAD",
        signal: AbortSignal.timeout(this.timeoutMs),
      }).catch((err: unknown) => {
        throw new SearchUnavailableError(`Elasticsearch unreachable: ${String(err)}`);
      });
      if (exists.status === 404) await this.req("PUT", `/${index}`, { mappings });
    }
  }

  async indexJob(doc: JobDoc): Promise<void> {
    // PUT with our own id = upsert: re-running a sync replaces the document (idempotent).
    // refresh=wait_for: the change is searchable when this returns (fine at our write volume).
    await this.req(
      "PUT",
      `/${this.jobsIndex}/_doc/${encodeURIComponent(doc.jobId)}?refresh=wait_for`,
      {
        user_id: doc.userId,
        title: doc.title,
        description: doc.description,
        skills: doc.skills.join(", "),
        ...(doc.vector ? { vector: doc.vector } : {}),
      },
    );
  }

  async deleteJob(jobId: string): Promise<void> {
    await this.req(
      "DELETE",
      `/${this.jobsIndex}/_doc/${encodeURIComponent(jobId)}?refresh=wait_for`,
    );
  }

  async indexKnowledge(docs: KnowledgeDoc[]): Promise<void> {
    if (docs.length === 0) return;
    // _bulk: one request for all entries (NDJSON: an action line, then the document line).
    const lines = docs.flatMap((d) => [
      JSON.stringify({ index: { _index: this.knowledgeIndex, _id: d.id } }),
      JSON.stringify({
        skill: d.skill,
        title: d.title,
        text: d.text,
        ...(d.vector ? { vector: d.vector } : {}),
      }),
    ]);
    const res = await this.req("POST", "/_bulk?refresh=wait_for", lines.join("\n") + "\n", true);
    if (res?.errors) throw new SearchUnavailableError("bulk indexing reported errors");
  }

  async similarJobs(q: {
    userId: string;
    text: string;
    vector: number[] | null;
    excludeId: string;
    size: number;
  }): Promise<RankedLists> {
    const filter = {
      bool: {
        filter: [{ term: { user_id: q.userId } }],
        must_not: [{ ids: { values: [q.excludeId] } }],
      },
    };
    const keyword = this.req("POST", `/${this.jobsIndex}/_search`, {
      size: q.size,
      _source: false,
      query: {
        bool: {
          ...filter.bool,
          must: [
            { multi_match: { query: q.text, fields: ["title^2", "skills^2", "description"] } },
          ],
        },
      },
    });
    const vector = q.vector
      ? this.req("POST", `/${this.jobsIndex}/_search`, {
          size: q.size,
          _source: false,
          // The filter runs INSIDE the kNN search, so we get k results that all pass it
          // (filtering afterwards could leave fewer than k, or none).
          knn: { field: "vector", query_vector: q.vector, k: q.size, num_candidates: 50, filter },
        })
      : Promise.resolve({ hits: { hits: [] } });
    const [kw, vec] = await Promise.all([keyword, vector]);
    return { keyword: ids(kw), vector: ids(vec) };
  }

  async knowledge(q: {
    text: string;
    vector: number[] | null;
    skills: string[];
    size: number;
  }): Promise<RankedLists> {
    const keyword = this.req("POST", `/${this.knowledgeIndex}/_search`, {
      size: q.size,
      _source: false,
      query: {
        bool: {
          should: [
            { multi_match: { query: q.text, fields: ["title^2", "text"] } },
            { terms: { skill: q.skills, boost: 3 } }, // notes about the actual gaps rank higher
          ],
        },
      },
    });
    const vector = q.vector
      ? this.req("POST", `/${this.knowledgeIndex}/_search`, {
          size: q.size,
          _source: false,
          knn: { field: "vector", query_vector: q.vector, k: q.size, num_candidates: 50 },
        })
      : Promise.resolve({ hits: { hits: [] } });
    const [kw, vec] = await Promise.all([keyword, vector]);
    return { keyword: ids(kw), vector: ids(vec) };
  }
}

function ids(res: EsResponse): string[] {
  return (res?.hits?.hits ?? []).map((h) => h._id);
}
