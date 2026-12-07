// reindex.ts — rebuilds Elasticsearch from scratch: creates the indices, indexes the knowledge
// notes, and re-indexes EVERY job from Postgres. This is why ES can be thrown away at any time:
// Postgres is the source of truth and ES is a derived, rebuildable view. Run: `npm run search:seed`.
import { pathToFileURL } from "node:url";
import { createPool, type Db } from "../db/pool.js";
import { HttpMlClient, type MlClient } from "../services/mlClient.js";
import { jobEmbeddingText } from "../worker/outbox.js";
import { EsSearch } from "./elastic.js";
import { loadKnowledge } from "./knowledge.js";
import type { SearchClient } from "./search.js";

const BATCH = 32; // texts per /embed call (the ML service accepts up to 64)

export async function reindexAll(
  db: Db,
  search: SearchClient,
  ml: MlClient,
): Promise<{ knowledge: number; jobs: number }> {
  await search.ensureIndices();

  const entries = loadKnowledge();
  for (let i = 0; i < entries.length; i += BATCH) {
    const chunk = entries.slice(i, i + BATCH);
    const vectors = await ml.embed(
      chunk.map((e) => `${e.title}\n${e.text}`),
      "passage",
      "reindex-knowledge",
    );
    await search.indexKnowledge(chunk.map((e, j) => ({ ...e, vector: vectors[j] ?? null })));
  }

  const { rows: jobs } = await db.query<{
    id: string;
    user_id: string;
    title: string;
    description: string;
    skills: string[];
  }>(
    `SELECT j.id, j.user_id, j.title, j.description,
            coalesce(array_agg(s.name ORDER BY s.name) FILTER (WHERE s.name IS NOT NULL), '{}')
              AS skills
       FROM jobs j
       LEFT JOIN job_skills js ON js.job_id = j.id
       LEFT JOIN skills s ON s.id = js.skill_id
      GROUP BY j.id`,
  );
  for (let i = 0; i < jobs.length; i += BATCH) {
    const chunk = jobs.slice(i, i + BATCH);
    const vectors = await ml.embed(chunk.map(jobEmbeddingText), "passage", "reindex-jobs");
    for (const [j, job] of chunk.entries()) {
      await search.indexJob({
        jobId: job.id,
        userId: job.user_id,
        title: job.title,
        description: job.description,
        skills: job.skills,
        vector: vectors[j] ?? null,
      });
    }
  }
  return { knowledge: entries.length, jobs: jobs.length };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = createPool(process.env.DATABASE_URL ?? "");
  const ml = new HttpMlClient(process.env.ML_SERVICE_URL ?? "http://localhost:8000", 120_000);
  const search = new EsSearch(process.env.ES_URL || "http://localhost:9200", 30_000);
  reindexAll(db, search, ml)
    .then((r) => console.log(`indexed ${r.knowledge} knowledge notes + ${r.jobs} jobs`))
    .catch((err: unknown) => {
      console.error("reindex failed:", err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => db.end());
}
