# 003 — Transactional outbox to sync Postgres → Neo4j

- **Status:** accepted · **Date:** 2026-12-03 · **Stage:** 0 (table), 3 (worker)

## Context
After saving a resume we must update Neo4j. Writing to both directly ("dual write") leaves them inconsistent if the second write fails or the process dies between them.

## Decision
In the **same Postgres transaction** as the resume/job, insert a `graph_outbox` row `(entity, entity_id)`. A worker polls due rows with `FOR UPDATE SKIP LOCKED`, reads the entity's **current** state from Postgres, and applies idempotent `MERGE`s (or `DETACH DELETE` if the entity is gone). On failure it increments `attempts`, sets `next_run_at` with exponential backoff, and marks the row `failed` after N tries.

## Alternatives
- **Dual write** — silent inconsistency on partial failure.
- **2PC / XA** — not supported across Postgres and Neo4j in practice; complex.
- **CDC (Debezium + Kafka)** — the right tool at scale, far too heavy for this project.
- **Event-based outbox (store the payload)** — replaying old payloads can apply stale data. Our state-based rows can't.

## Consequences
+ Postgres commit = guaranteed eventual sync. Crashes just leave rows `pending`.
+ Re-running a row is safe (MERGE is idempotent).
− Neo4j is eventually consistent. Scoring passes the candidate's skills **from Postgres** into the related-skills query, so a lagging graph doesn't change the score.
