// matchService.ts — creates and reads matches. The flow of one match (docs/architecture.md):
// load skills from Postgres (scoped by user) → related skills from Neo4j (optional) →
// computeMatchScore (pure) → LLM explanation (optional) → save a snapshot row.
// Two graceful-degradation paths: Neo4j down → exact matches only (graphAvailable: false);
// explanation fails → saved with explanation = null. Neither blocks the user.
import type { Db } from "../db/pool.js";
import { notFound } from "../errors.js";
import type { GraphClient } from "../graph/graph.js";
import { logger } from "../logger.js";
import {
  computeMatchScore,
  type BreakdownItem,
  type JobSkillInput,
  type RelatedHit,
} from "../scoring/computeMatchScore.js";
import type { MlClient } from "./mlClient.js";
import type { Page } from "./pagination.js";

interface MatchDeps {
  db: Db;
  graph: GraphClient;
  ml: MlClient;
}

interface MatchRow {
  id: string;
  resume_id: string;
  job_id: string;
  score: string; // numeric → string from pg
  breakdown: BreakdownItem[];
  explanation: string | null;
  graph_available: boolean;
  created_at: Date;
}

/** The API response shape (docs/api.md → POST /matches). missing/relatedYouHave come from breakdown. */
function toResponse(row: MatchRow) {
  return {
    id: row.id,
    resumeId: row.resume_id,
    jobId: row.job_id,
    createdAt: row.created_at.toISOString(),
    score: Number(row.score),
    breakdown: row.breakdown,
    missing: row.breakdown.filter((b) => b.match === "missing").map((b) => b.skill),
    relatedYouHave: row.breakdown
      .filter((b) => b.match === "related")
      .map((b) => ({ missing: b.skill, via: b.via, credit: b.credit })),
    explanation: row.explanation,
    graphAvailable: row.graph_available,
  };
}

/** Candidate skill names for a resume the user owns, or null if it isn't theirs / doesn't exist. */
async function resumeSkillNames(
  db: Db,
  userId: string,
  resumeId: string,
): Promise<string[] | null> {
  const { rows } = await db.query<{ owned: boolean; name: string | null }>(
    `SELECT true AS owned, s.name FROM resumes r
       LEFT JOIN resume_skills rs ON rs.resume_id = r.id
       LEFT JOIN skills s ON s.id = rs.skill_id
      WHERE r.id = $1 AND r.user_id = $2`,
    [resumeId, userId],
  );
  if (rows.length === 0) return null;
  return rows.flatMap((r) => (r.name ? [r.name] : []));
}

async function jobSkillInputs(
  db: Db,
  userId: string,
  jobId: string,
): Promise<JobSkillInput[] | null> {
  const { rows } = await db.query<{ name: string | null; required: boolean | null }>(
    `SELECT s.name, js.required FROM jobs j
       LEFT JOIN job_skills js ON js.job_id = j.id
       LEFT JOIN skills s ON s.id = js.skill_id
      WHERE j.id = $1 AND j.user_id = $2`,
    [jobId, userId],
  );
  if (rows.length === 0) return null;
  return rows.flatMap((r) => (r.name ? [{ name: r.name, required: r.required ?? true }] : []));
}

/** Related hits from Neo4j, or [] + graphAvailable=false if Neo4j is down/slow. */
async function relatedHitsOrNothing(
  graph: GraphClient,
  have: string[],
  missing: string[],
  requestId: string,
): Promise<{ hits: RelatedHit[]; graphAvailable: boolean }> {
  try {
    return { hits: await graph.relatedForMissing(have, missing), graphAvailable: true };
  } catch (err) {
    logger.warn("graph unavailable, scoring exact matches only", {
      requestId,
      err: err instanceof Error ? err.message : String(err),
    });
    return { hits: [], graphAvailable: false };
  }
}

export async function createMatch(
  { db, graph, ml }: MatchDeps,
  userId: string,
  resumeId: string,
  jobId: string,
  requestId: string,
) {
  // 1. Both must belong to this user. Not yours = not found (404), same as missing.
  const have = await resumeSkillNames(db, userId, resumeId);
  if (!have) throw notFound("Resume");
  const jobSkills = await jobSkillInputs(db, userId, jobId);
  if (!jobSkills) throw notFound("Job");

  // 2. Related skills only for what's missing; candidate skills come from Postgres (source of
  //    truth), so the result doesn't depend on the outbox worker having synced this resume.
  const haveSet = new Set(have);
  const missing = jobSkills.filter((s) => !haveSet.has(s.name)).map((s) => s.name);
  const { hits, graphAvailable } = await relatedHitsOrNothing(graph, have, missing, requestId);

  // 3. The score: deterministic code, never the LLM.
  const result = computeMatchScore(jobSkills, have, hits);

  // 4. Explanation of the FIXED score. Optional: a slow or failing LLM doesn't lose the match.
  let explanation: string | null = null;
  try {
    explanation = await ml.explain(result.score, result.breakdown, requestId);
  } catch (err) {
    logger.warn("explanation failed, saving match without it", {
      requestId,
      err: err instanceof Error ? err.message : String(err),
    });
  }

  // 5. One INSERT (no transaction needed). The composite FKs (resume_id, user_id) and
  //    (job_id, user_id) make the DB itself refuse a cross-user match.
  const { rows } = await db.query<MatchRow>(
    `INSERT INTO match_results
       (user_id, resume_id, job_id, score, breakdown, explanation, graph_available)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, resume_id, job_id, score::text, breakdown, explanation, graph_available, created_at`,
    [
      userId,
      resumeId,
      jobId,
      result.score,
      JSON.stringify(result.breakdown),
      explanation,
      graphAvailable,
    ],
  );
  return toResponse(rows[0]!);
}

export async function getMatch(db: Db, userId: string, matchId: string) {
  const { rows } = await db.query<MatchRow>(
    `SELECT id, resume_id, job_id, score::text, breakdown, explanation, graph_available, created_at
       FROM match_results WHERE id = $1 AND user_id = $2`,
    [matchId, userId],
  );
  if (!rows[0]) throw notFound("Match");
  return toResponse(rows[0]);
}

export async function listMatches(db: Db, userId: string, page: Page) {
  // Uses match_results_user_created_idx (user_id, created_at DESC).
  const { rows } = await db.query<{
    id: string;
    resume_id: string;
    resume_title: string;
    job_id: string;
    job_title: string;
    score: string;
    created_at: Date;
  }>(
    `SELECT m.id, m.resume_id, r.title AS resume_title, m.job_id, j.title AS job_title,
            m.score::text, m.created_at
       FROM match_results m
       JOIN resumes r ON r.id = m.resume_id
       JOIN jobs j ON j.id = m.job_id
      WHERE m.user_id = $1
      ORDER BY m.created_at DESC, m.id
      LIMIT $2 OFFSET $3`,
    [userId, page.limit, page.offset],
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      resumeId: r.resume_id,
      resumeTitle: r.resume_title,
      jobId: r.job_id,
      jobTitle: r.job_title,
      score: Number(r.score),
      createdAt: r.created_at.toISOString(),
    })),
    limit: page.limit,
    offset: page.offset,
  };
}

/**
 * The user's jobs ranked for one resume. Neo4j pre-filters by shared-skill count (cheap), then
 * each candidate job gets the real computeMatchScore. If Neo4j is down, Postgres does the
 * pre-filter instead, so the endpoint still works (just without related-skill credit).
 */
export async function topJobsForResume(
  { db, graph }: Omit<MatchDeps, "ml">,
  userId: string,
  resumeId: string,
  limit: number,
  requestId: string,
) {
  const have = await resumeSkillNames(db, userId, resumeId);
  if (!have) throw notFound("Resume");

  const { rows: jobs } = await db.query<{ id: string; title: string }>(
    "SELECT id, title FROM jobs WHERE user_id = $1 ORDER BY created_at DESC LIMIT 500",
    [userId],
  );
  const titles = new Map(jobs.map((j) => [j.id, j.title]));
  const poolSize = limit * 3; // score a few more than we return; the pre-filter is approximate

  let candidateIds: string[];
  let graphAvailable = true;
  try {
    const top = await graph.topJobsForResume(resumeId, [...titles.keys()], poolSize);
    candidateIds = top.map((t) => t.jobId);
  } catch {
    graphAvailable = false;
    const { rows } = await db.query<{ job_id: string }>(
      `SELECT js.job_id FROM job_skills js
         JOIN jobs j ON j.id = js.job_id AND j.user_id = $1
         JOIN resume_skills rs ON rs.skill_id = js.skill_id AND rs.resume_id = $2
        GROUP BY js.job_id ORDER BY count(*) DESC, js.job_id LIMIT $3`,
      [userId, resumeId, poolSize],
    );
    candidateIds = rows.map((r) => r.job_id);
  }

  const scored = [];
  for (const jobId of candidateIds) {
    const jobSkills = (await jobSkillInputs(db, userId, jobId)) ?? [];
    const haveSet = new Set(have);
    const missing = jobSkills.filter((s) => !haveSet.has(s.name)).map((s) => s.name);
    const hits = graphAvailable
      ? (await relatedHitsOrNothing(graph, have, missing, requestId)).hits
      : [];
    scored.push({
      jobId,
      title: titles.get(jobId)!,
      score: computeMatchScore(jobSkills, have, hits).score,
    });
  }
  scored.sort((a, b) => b.score - a.score || a.jobId.localeCompare(b.jobId));
  return { items: scored.slice(0, limit), graphAvailable };
}
