// resumeService.ts — resume CRUD. EVERY query includes user_id: a resume that exists but belongs to
// someone else is reported as "not found" (404), so ids can't be probed (no IDOR).
import { withTransaction, type Db } from "../db/pool.js";
import { notFound } from "../errors.js";
import type { Page } from "./pagination.js";
import { enqueueGraphSync, upsertSkillIds } from "./skills.js";

export type SkillLevel = "beginner" | "intermediate" | "advanced" | "expert";

export interface ResumeSkill {
  name: string;
  level: SkillLevel | null;
  years: number | null;
}

export interface NewResume {
  title: string;
  source: "pdf" | "text";
  rawText: string;
  skills: ResumeSkill[]; // already normalised + deduped (see dedupeResumeSkills)
}

interface ResumeRow {
  id: string;
  title: string;
  source: "pdf" | "text";
  raw_text: string;
  created_at: Date;
}

async function skillsOf(db: Db, resumeId: string): Promise<ResumeSkill[]> {
  const { rows } = await db.query<{ name: string; level: SkillLevel | null; years: string | null }>(
    `SELECT s.name, rs.level, rs.years::text
       FROM resume_skills rs JOIN skills s ON s.id = rs.skill_id
      WHERE rs.resume_id = $1
      ORDER BY s.name`,
    [resumeId],
  );
  // numeric comes back from pg as a string (to avoid float rounding); convert at the edge.
  return rows.map((r) => ({
    name: r.name,
    level: r.level,
    years: r.years === null ? null : Number(r.years),
  }));
}

export async function createResume(db: Db, userId: string, input: NewResume) {
  // One transaction: the resume, its skills and the outbox row all commit, or none do.
  // NOTE: the slow LLM call has already happened BEFORE this function (in the route), so no
  // pooled connection is held while waiting for the LLM.
  const row = await withTransaction(db, async (tx) => {
    const { rows } = await tx.query<ResumeRow>(
      `INSERT INTO resumes (user_id, title, source, raw_text) VALUES ($1, $2, $3, $4)
       RETURNING id, title, source, raw_text, created_at`,
      [userId, input.title, input.source, input.rawText],
    );
    const resume = rows[0]!;
    const ids = await upsertSkillIds(
      tx,
      input.skills.map((s) => s.name),
    );
    if (input.skills.length > 0) {
      // unnest() turns 3 parallel arrays into rows: one INSERT for all skills, not one per skill.
      await tx.query(
        `INSERT INTO resume_skills (resume_id, skill_id, level, years)
         SELECT $1, * FROM unnest($2::bigint[], $3::text[], $4::numeric[])`,
        [
          resume.id,
          input.skills.map((s) => ids.get(s.name)),
          input.skills.map((s) => s.level),
          input.skills.map((s) => s.years),
        ],
      );
    }
    await enqueueGraphSync(tx, "resume", resume.id);
    return resume;
  });
  return {
    id: row.id,
    title: row.title,
    source: row.source,
    createdAt: row.created_at.toISOString(),
    skills: [...input.skills].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export async function listResumes(db: Db, userId: string, page: Page) {
  // Uses index resumes_user_created_idx (user_id, created_at DESC): no sort step needed.
  const { rows } = await db.query<ResumeRow & { skill_count: number }>(
    `SELECT r.id, r.title, r.source, r.created_at,
            (SELECT count(*)::int FROM resume_skills rs WHERE rs.resume_id = r.id) AS skill_count
       FROM resumes r
      WHERE r.user_id = $1
      ORDER BY r.created_at DESC, r.id
      LIMIT $2 OFFSET $3`,
    [userId, page.limit, page.offset],
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      title: r.title,
      source: r.source,
      createdAt: r.created_at.toISOString(),
      skillCount: r.skill_count,
    })),
    limit: page.limit,
    offset: page.offset,
  };
}

export async function getResume(db: Db, userId: string, resumeId: string) {
  const { rows } = await db.query<ResumeRow>(
    `SELECT id, title, source, raw_text, created_at FROM resumes WHERE id = $1 AND user_id = $2`,
    [resumeId, userId],
  );
  const r = rows[0];
  if (!r) throw notFound("Resume");
  return {
    id: r.id,
    title: r.title,
    source: r.source,
    createdAt: r.created_at.toISOString(),
    rawText: r.raw_text,
    skills: await skillsOf(db, r.id),
  };
}

export async function deleteResume(db: Db, userId: string, resumeId: string): Promise<void> {
  await withTransaction(db, async (tx) => {
    const { rowCount } = await tx.query("DELETE FROM resumes WHERE id = $1 AND user_id = $2", [
      resumeId,
      userId,
    ]);
    if (rowCount === 0) throw notFound("Resume");
    // The worker will find the resume gone and DETACH DELETE its Candidate node.
    await enqueueGraphSync(tx, "resume", resumeId);
  });
}
