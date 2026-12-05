// jobService.ts — job description CRUD. Same shape and same user_id scoping as resumeService.
import { withTransaction, type Db } from "../db/pool.js";
import { notFound } from "../errors.js";
import type { Page } from "./pagination.js";
import { enqueueGraphSync, upsertSkillIds } from "./skills.js";

export interface JobSkill {
  name: string;
  required: boolean; // required → weight 2 in the score, nice-to-have → weight 1
}

export interface NewJob {
  title: string;
  company: string | null;
  description: string;
  skills: JobSkill[];
}

interface JobRow {
  id: string;
  title: string;
  company: string | null;
  description: string;
  category: string | null;
  created_at: Date;
}

export async function jobSkillsOf(db: Db, jobId: string): Promise<JobSkill[]> {
  const { rows } = await db.query<JobSkill>(
    `SELECT s.name, js.required
       FROM job_skills js JOIN skills s ON s.id = js.skill_id
      WHERE js.job_id = $1
      ORDER BY js.required DESC, s.name`,
    [jobId],
  );
  return rows;
}

export async function createJob(db: Db, userId: string, input: NewJob) {
  const row = await withTransaction(db, async (tx) => {
    const { rows } = await tx.query<JobRow>(
      `INSERT INTO jobs (user_id, title, company, description) VALUES ($1, $2, $3, $4)
       RETURNING id, title, company, description, category, created_at`,
      [userId, input.title, input.company, input.description],
    );
    const job = rows[0]!;
    const ids = await upsertSkillIds(
      tx,
      input.skills.map((s) => s.name),
    );
    if (input.skills.length > 0) {
      await tx.query(
        `INSERT INTO job_skills (job_id, skill_id, required)
         SELECT $1, * FROM unnest($2::bigint[], $3::boolean[])`,
        [job.id, input.skills.map((s) => ids.get(s.name)), input.skills.map((s) => s.required)],
      );
    }
    await enqueueGraphSync(tx, "job", job.id);
    return job;
  });
  return {
    id: row.id,
    title: row.title,
    company: row.company,
    category: row.category,
    createdAt: row.created_at.toISOString(),
    skills: [...input.skills].sort(
      (a, b) => Number(b.required) - Number(a.required) || a.name.localeCompare(b.name),
    ),
  };
}

/** Sets jobs.category (Stage 7 classifier). Scoped by user like every other write. */
export async function setJobCategory(db: Db, userId: string, jobId: string, category: string) {
  await db.query("UPDATE jobs SET category = $3 WHERE id = $1 AND user_id = $2", [
    jobId,
    userId,
    category,
  ]);
}

export async function listJobs(db: Db, userId: string, page: Page) {
  const { rows } = await db.query<JobRow & { skill_count: number }>(
    `SELECT j.id, j.title, j.company, j.category, j.created_at,
            (SELECT count(*)::int FROM job_skills js WHERE js.job_id = j.id) AS skill_count
       FROM jobs j
      WHERE j.user_id = $1
      ORDER BY j.created_at DESC, j.id
      LIMIT $2 OFFSET $3`,
    [userId, page.limit, page.offset],
  );
  return {
    items: rows.map((r) => ({
      id: r.id,
      title: r.title,
      company: r.company,
      category: r.category,
      createdAt: r.created_at.toISOString(),
      skillCount: r.skill_count,
    })),
    limit: page.limit,
    offset: page.offset,
  };
}

export async function getJob(db: Db, userId: string, jobId: string) {
  const { rows } = await db.query<JobRow>(
    `SELECT id, title, company, description, category, created_at
       FROM jobs WHERE id = $1 AND user_id = $2`,
    [jobId, userId],
  );
  const j = rows[0];
  if (!j) throw notFound("Job");
  return {
    id: j.id,
    title: j.title,
    company: j.company,
    category: j.category,
    createdAt: j.created_at.toISOString(),
    description: j.description,
    skills: await jobSkillsOf(db, j.id),
  };
}

export async function deleteJob(db: Db, userId: string, jobId: string): Promise<void> {
  await withTransaction(db, async (tx) => {
    const { rowCount } = await tx.query("DELETE FROM jobs WHERE id = $1 AND user_id = $2", [
      jobId,
      userId,
    ]);
    if (rowCount === 0) throw notFound("Job");
    await enqueueGraphSync(tx, "job", jobId);
  });
}
