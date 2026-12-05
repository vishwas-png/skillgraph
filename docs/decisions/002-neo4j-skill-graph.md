# 002 — Neo4j for skill relationships

- **Status:** accepted · **Date:** 2026-12-03 · **Stage:** 0

## Context
Partial credit needs "which of my skills are related to a skill I'm missing, within 2 hops, and how strongly". That is a variable-length path query over weighted edges.

## Decision
Store `(Candidate)-[:HAS]->(Skill)<-[:REQUIRES]-(Job)` and `(Skill)-[:RELATED_TO {weight}]-(Skill)` in Neo4j 5. Uniqueness constraints on `Skill.name`, `Candidate.resume_id` and `Job.job_id` make `MERGE` safe to retry.

## Alternatives
- **Recursive CTE in Postgres** over a `skill_relations` table — works fine at ~40 edges, but the 2-hop weighted query is longer and harder to read. Honest note: v1 could ship without Neo4j.
- **Precompute related pairs in a table** — fast reads, but must be recomputed whenever edges change.

## Consequences
+ The related-skills query is short and readable (`[:RELATED_TO*1..2]`).
+ Good interview material: graph modelling, MERGE, idempotency.
− One more service (~1 GB RAM locally; AuraDB Free as a backup).
− Needs graceful degradation: if Neo4j is down, score exact matches only (`graphAvailable: false`).
