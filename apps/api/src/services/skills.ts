// skills.ts — shared helpers for the skills table: upsert names, get their ids, enqueue graph sync.
import type { Tx } from "../db/pool.js";

/** Inserts any new skill names and returns name → id for all of them, in 2 queries total. */
export async function upsertSkillIds(tx: Tx, names: string[]): Promise<Map<string, string>> {
  if (names.length === 0) return new Map();
  // ON CONFLICT DO NOTHING: skills are shared, so "python" may already exist (or be inserted by a
  // parallel request right now). Either way we then read back every id.
  await tx.query(
    "INSERT INTO skills (name) SELECT unnest($1::text[]) ON CONFLICT (name) DO NOTHING",
    [names],
  );
  const { rows } = await tx.query<{ id: string; name: string }>(
    "SELECT id::text, name FROM skills WHERE name = ANY($1::text[])",
    [names],
  );
  return new Map(rows.map((r) => [r.name, r.id]));
}

/**
 * Records "Neo4j (and, for jobs, Elasticsearch) must catch up with this resume/job" in the SAME
 * transaction as the change.
 * If the transaction rolls back, the outbox row disappears with it, so the graph never hears
 * about a resume that was never saved (see docs/decisions/003-transactional-outbox.md).
 */
export async function enqueueSync(
  tx: Tx,
  entity: "resume" | "job",
  entityId: string,
): Promise<void> {
  // Neo4j needs both resumes and jobs; Elasticsearch only indexes jobs (Stage 6).
  // One row per target, so each store syncs (and fails) independently.
  await tx.query("INSERT INTO graph_outbox (entity, entity_id, target) VALUES ($1, $2, 'graph')", [
    entity,
    entityId,
  ]);
  if (entity === "job") {
    await tx.query(
      "INSERT INTO graph_outbox (entity, entity_id, target) VALUES ($1, $2, 'search')",
      [entity, entityId],
    );
  }
}
