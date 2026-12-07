// searchService.ts — Stage 6 features: similar jobs (hybrid BM25 + vector search) and the
// gap-advice chat (RAG). Both degrade gracefully: if Elasticsearch is off or down, similar jobs
// come from a Postgres shared-skills query and advice retrieves notes by skill name.
import type { Db } from "../db/pool.js";
import { notFound } from "../errors.js";
import { logger } from "../logger.js";
import { loadKnowledge, knowledgeForSkills, type KnowledgeEntry } from "../search/knowledge.js";
import { rrf } from "../search/rrf.js";
import type { SearchClient } from "../search/search.js";
import { jobEmbeddingText } from "../worker/outbox.js";
import { getMatch } from "./matchService.js";
import type { MlClient } from "./mlClient.js";

interface SearchDeps {
  db: Db;
  ml: MlClient;
  search: SearchClient | null;
}

const KNOWLEDGE = loadKnowledge(); // validated once at startup; small (≈35 notes)
const KNOWLEDGE_BY_ID = new Map(KNOWLEDGE.map((e) => [e.id, e]));
const PASSAGES = 4; // notes sent to the LLM: enough to cover 2–3 gaps, small enough to stay cheap

function warn(msg: string, requestId: string, err: unknown): void {
  logger.warn(msg, { requestId, err: err instanceof Error ? err.message : String(err) });
}

/** Embeds one query text, or returns null (→ keyword-only search) if the ML service fails. */
async function embedOrNull(
  ml: MlClient,
  text: string,
  requestId: string,
): Promise<number[] | null> {
  try {
    return (await ml.embed([text], "query", requestId))[0] ?? null;
  } catch (err) {
    warn("embedding failed, keyword search only", requestId, err);
    return null;
  }
}

export async function similarJobs(
  { db, ml, search }: SearchDeps,
  userId: string,
  jobId: string,
  limit: number,
  requestId: string,
) {
  const { rows } = await db.query<{ title: string; description: string; skills: string[] }>(
    `SELECT j.title, j.description,
            coalesce(array_agg(s.name ORDER BY s.name) FILTER (WHERE s.name IS NOT NULL), '{}')
              AS skills
       FROM jobs j
       LEFT JOIN job_skills js ON js.job_id = j.id
       LEFT JOIN skills s ON s.id = js.skill_id
      WHERE j.id = $1 AND j.user_id = $2
      GROUP BY j.id`,
    [jobId, userId],
  );
  const job = rows[0];
  if (!job) throw notFound("Job");

  // "hybrid" = Elasticsearch BM25 + kNN fused with RRF; "postgres" = shared-skill fallback.
  let mode: "hybrid" | "postgres" = "postgres";
  let ids: string[] = [];
  if (search) {
    try {
      const vector = await embedOrNull(ml, jobEmbeddingText(job), requestId);
      const lists = await search.similarJobs({
        userId,
        text: `${job.title} ${job.skills.join(" ")}`,
        vector,
        excludeId: jobId,
        size: limit * 2, // fetch extra: some hits may be stale (deleted since indexing)
      });
      ids = rrf([lists.keyword, lists.vector]).map((f) => f.id);
      mode = "hybrid";
    } catch (err) {
      warn("search unavailable, similar jobs from Postgres", requestId, err);
    }
  }
  if (mode === "postgres") {
    // The user's other jobs ranked by how many skills they share with this one.
    const { rows: shared } = await db.query<{ id: string }>(
      `SELECT j.id
         FROM jobs j
         JOIN job_skills js ON js.job_id = j.id
        WHERE j.user_id = $1 AND j.id <> $2
          AND js.skill_id IN (SELECT skill_id FROM job_skills WHERE job_id = $2)
        GROUP BY j.id ORDER BY count(*) DESC, j.id LIMIT $3`,
      [userId, jobId, limit],
    );
    ids = shared.map((r) => r.id);
  }

  // Postgres has the final say: drop hits that were deleted (or aren't this user's) since ES
  // indexed them, and take titles from the source of truth rather than from the index.
  const { rows: live } = await db.query<{ id: string; title: string; company: string | null }>(
    "SELECT id::text, title, company FROM jobs WHERE user_id = $1 AND id = ANY($2::uuid[])",
    [userId, ids],
  );
  const byId = new Map(live.map((j) => [j.id, j]));
  const items = ids.flatMap((id) => {
    const j = byId.get(id);
    return j ? [{ jobId: id, title: j.title, company: j.company }] : [];
  });
  return { items: items.slice(0, limit), mode };
}

/** Retrieval for the advice chat: hybrid search over the notes, or notes for the gap skills. */
async function retrieveNotes(
  { ml, search }: SearchDeps,
  question: string,
  gaps: string[],
  requestId: string,
): Promise<{ notes: KnowledgeEntry[]; mode: "hybrid" | "skills" }> {
  if (search) {
    try {
      const text = `${question}
Skills: ${gaps.join(", ")}`;
      const vector = await embedOrNull(ml, text, requestId);
      const lists = await search.knowledge({ text, vector, skills: gaps, size: PASSAGES * 2 });
      const notes = rrf([lists.keyword, lists.vector])
        .flatMap((f) => KNOWLEDGE_BY_ID.get(f.id) ?? []) // text comes from our file, not the index
        .slice(0, PASSAGES);
      return { notes, mode: "hybrid" };
    } catch (err) {
      warn("search unavailable, notes by skill name", requestId, err);
    }
  }
  return { notes: knowledgeForSkills(KNOWLEDGE, gaps, PASSAGES), mode: "skills" };
}

/**
 * Gap-advice chat for one match (RAG). The gaps are the match's missing/related skills, biggest
 * first (the breakdown is already sorted that way). The LLM may only cite the notes we retrieved;
 * the ML service validates that, and we map citations back to titles for the UI.
 */
export async function adviceForMatch(
  deps: SearchDeps,
  userId: string,
  matchId: string,
  question: string,
  requestId: string,
) {
  const match = await getMatch(deps.db, userId, matchId); // 404 if not this user's
  const gaps = match.breakdown.filter((b) => b.match !== "exact").map((b) => b.skill);
  const { notes, mode } = await retrieveNotes(deps, question, gaps, requestId);
  const answer = await deps.ml.advise(
    {
      question,
      gaps,
      passages: notes.map(({ id, skill, title, text }) => ({ id, skill, title, text })),
    },
    requestId,
  );
  return {
    answer: answer.answer,
    citations: answer.citations.flatMap((id) => {
      const n = KNOWLEDGE_BY_ID.get(id);
      return n ? [{ id, skill: n.skill, title: n.title }] : [];
    }),
    retrieval: mode,
  };
}
