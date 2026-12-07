// outbox.ts — drains graph_outbox: makes Neo4j (target 'graph') and Elasticsearch (target
// 'search', Stage 6) match Postgres for each changed resume/job. Rows are written in the same
// transaction as the data (services/skills.ts → enqueueSync), so a committed change is
// guaranteed to reach each store eventually (transactional outbox, ADR 003).
import { withTransaction, type Db, type Tx } from "../db/pool.js";
import type { GraphClient } from "../graph/graph.js";
import { logger } from "../logger.js";
import type { SearchClient } from "../search/search.js";
import type { MlClient } from "../services/mlClient.js";

/** Who handles each target. A missing handler = that target's rows stay pending (e.g. no
 *  Elasticsearch on this laptop); they sync later, once a worker with that handler runs. */
export interface OutboxHandlers {
  graph?: GraphClient;
  search?: { client: SearchClient; ml: MlClient };
}

export interface OutboxOptions {
  batchSize?: number;
  maxAttempts?: number; // after this many failures a row is marked 'failed' (a dead letter)
  random?: () => number; // injectable for tests (jitter)
}

interface OutboxRow {
  id: string;
  target: "graph" | "search";
  entity: "resume" | "job";
  entity_id: string;
  attempts: number;
}

const BASE_DELAY_MS = 2_000;
const MAX_DELAY_MS = 5 * 60_000;

/**
 * Exponential backoff with jitter: 2 s, 4 s, 8 s … capped at 5 min, ± up to 20 %.
 * Doubling gives a struggling Neo4j room to recover; jitter stops many rows (or many workers)
 * from all retrying at the same instant.
 */
export function backoffMs(attempts: number, random: () => number = Math.random): number {
  const exp = Math.min(BASE_DELAY_MS * 2 ** Math.max(attempts - 1, 0), MAX_DELAY_MS);
  return Math.round(exp * (0.8 + 0.4 * random()));
}

/** The text a job is embedded from: title and skills first (they carry the most meaning), then
 *  the description, cut to the ML service's per-text limit. Also used for similar-job queries,
 *  so the query and the indexed documents are embedded the same way. */
export function jobEmbeddingText(job: {
  title: string;
  description: string;
  skills: string[];
}): string {
  return `${job.title}
Skills: ${job.skills.join(", ")}
${job.description}`.slice(0, 8000);
}

/** Reads the job's CURRENT state from Postgres, embeds it, and upserts it into Elasticsearch
 *  (or deletes it if the job is gone). If embedding fails we throw → normal retry/backoff, so a
 *  job is never silently indexed without its vector. */
async function syncSearch(
  tx: Tx,
  h: NonNullable<OutboxHandlers["search"]>,
  row: OutboxRow,
): Promise<void> {
  const { rows } = await tx.query<{
    user_id: string;
    title: string;
    description: string;
    skills: string[];
  }>(
    `SELECT j.user_id, j.title, j.description,
            coalesce(array_agg(s.name ORDER BY s.name) FILTER (WHERE s.name IS NOT NULL), '{}')
              AS skills
       FROM jobs j
       LEFT JOIN job_skills js ON js.job_id = j.id
       LEFT JOIN skills s ON s.id = js.skill_id
      WHERE j.id = $1
      GROUP BY j.id`,
    [row.entity_id],
  );
  const job = rows[0];
  if (!job) return h.client.deleteJob(row.entity_id);
  const [vector] = await h.ml.embed([jobEmbeddingText(job)], "passage", `outbox-${row.id}`);
  await h.client.indexJob({
    jobId: row.entity_id,
    userId: job.user_id,
    title: job.title,
    description: job.description,
    skills: job.skills,
    vector: vector ?? null,
  });
}

/** Reads the entity's CURRENT state from Postgres and makes the graph match it. */
async function syncGraph(tx: Tx, graph: GraphClient, row: OutboxRow): Promise<void> {
  if (row.entity === "resume") {
    const exists = await tx.query("SELECT 1 FROM resumes WHERE id = $1", [row.entity_id]);
    if (exists.rowCount === 0) return graph.deleteCandidate(row.entity_id); // deleted in Postgres
    const { rows } = await tx.query<{ name: string; level: string | null; years: string | null }>(
      `SELECT s.name, rs.level, rs.years::text FROM resume_skills rs
         JOIN skills s ON s.id = rs.skill_id WHERE rs.resume_id = $1`,
      [row.entity_id],
    );
    return graph.upsertCandidate(
      row.entity_id,
      rows.map((r) => ({
        name: r.name,
        level: r.level,
        years: r.years === null ? null : Number(r.years),
      })),
    );
  }
  const exists = await tx.query("SELECT 1 FROM jobs WHERE id = $1", [row.entity_id]);
  if (exists.rowCount === 0) return graph.deleteJob(row.entity_id);
  const { rows } = await tx.query<{ name: string; required: boolean }>(
    `SELECT s.name, js.required FROM job_skills js
       JOIN skills s ON s.id = js.skill_id WHERE js.job_id = $1`,
    [row.entity_id],
  );
  return graph.upsertJob(row.entity_id, rows);
}

/**
 * Claims up to `batchSize` due rows and syncs each one. Returns how many succeeded/failed.
 *
 * FOR UPDATE SKIP LOCKED: the claimed rows stay locked until our transaction ends, and other
 * workers SKIP them instead of waiting, so two API instances never process the same row and
 * never block each other. If this process crashes mid-batch, the transaction rolls back, the
 * locks vanish, and the rows are still 'pending' for the next run. Re-running is safe because
 * every graph write is an idempotent MERGE/replace of current state.
 */
export async function processOutboxBatch(
  db: Db,
  handlers: OutboxHandlers,
  opts: OutboxOptions = {},
): Promise<{ done: number; retried: number; failed: number }> {
  const { batchSize = 20, maxAttempts = 5, random = Math.random } = opts;
  const result = { done: 0, retried: 0, failed: 0 };
  // Only claim rows we can actually handle; the others wait for a worker that can.
  const targets = (["graph", "search"] as const).filter((t) => handlers[t]);
  if (targets.length === 0) return result;

  await withTransaction(db, async (tx) => {
    const { rows } = await tx.query<OutboxRow>(
      `SELECT id::text, target, entity, entity_id, attempts FROM graph_outbox
        WHERE status = 'pending' AND target = ANY($2::text[]) AND next_run_at <= now()
        ORDER BY next_run_at, id
        LIMIT $1
        FOR UPDATE SKIP LOCKED`,
      [batchSize, targets],
    );
    for (const row of rows) {
      try {
        if (row.target === "graph") await syncGraph(tx, handlers.graph!, row);
        else await syncSearch(tx, handlers.search!, row);
        await tx.query(
          `UPDATE graph_outbox SET status = 'done', attempts = attempts + 1, processed_at = now(),
                  last_error = NULL WHERE id = $1`,
          [row.id],
        );
        result.done++;
      } catch (err) {
        // One bad row must not block the rest of the batch: record the error and move on.
        const attempts = row.attempts + 1;
        const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
        if (attempts >= maxAttempts) {
          await tx.query(
            `UPDATE graph_outbox SET status = 'failed', attempts = $2, last_error = $3 WHERE id = $1`,
            [row.id, attempts, message],
          );
          result.failed++;
          logger.error("outbox row failed permanently", {
            id: row.id,
            target: row.target,
            entity: row.entity,
            err: message,
          });
        } else {
          await tx.query(
            `UPDATE graph_outbox SET attempts = $2, last_error = $3,
                    next_run_at = now() + ($4 || ' milliseconds')::interval WHERE id = $1`,
            [row.id, attempts, message, String(backoffMs(attempts, random))],
          );
          result.retried++;
          logger.warn("outbox row will retry", { id: row.id, attempts, err: message });
        }
      }
    }
  });
  return result;
}

/** Polls every `intervalMs`. Returns stop(), which waits for the batch in progress to finish. */
export function startOutboxWorker(
  db: Db,
  handlers: OutboxHandlers,
  intervalMs: number,
): () => Promise<void> {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let running: Promise<unknown> = Promise.resolve();

  const tick = () => {
    running = processOutboxBatch(db, handlers)
      .then((r) => {
        if (r.done || r.retried || r.failed) logger.info("outbox batch", r);
      })
      .catch((err: unknown) => {
        // e.g. Postgres down: log and try again next tick.
        logger.error("outbox batch error", {
          err: err instanceof Error ? err.message : String(err),
        });
      })
      .finally(() => {
        if (!stopped) timer = setTimeout(tick, intervalMs);
      });
  };
  timer = setTimeout(tick, intervalMs);

  return async () => {
    stopped = true;
    clearTimeout(timer);
    await running;
  };
}
