# 001 — PostgreSQL is the single source of truth

- **Status:** accepted · **Date:** 2026-12-03 · **Stage:** 0

## Context
We store users, documents, skills and match history, and we also need graph queries and (later) search. More than one store is involved, so one of them must win when they disagree.

## Decision
Every fact is written to Postgres first. Neo4j (and Elasticsearch in Stage 6) hold **derived** copies that can be rebuilt from Postgres plus files in git (`related-skills.json`).

## Alternatives
- **Neo4j as the primary store** — weak for auth data, reporting and multi-row constraints.
- **MongoDB** — we want joins, foreign keys and CHECK constraints, not schemaless documents.
- **Postgres only** (recursive CTE for related skills, pgvector for search) — a valid, simpler v1. We'd pick it for a small team. See ADR 002 for why Neo4j is still in.

## Consequences
+ Losing Neo4j is an availability problem, never a data-loss problem.
+ The DB enforces integrity (unique emails, FKs, score in 0..1, no cross-user matches).
− We need a sync mechanism (ADR 003) and must accept that the graph can briefly lag.
