# 006 — Compose profiles + memory limits for a 12 GB laptop

- **Status:** accepted · **Date:** 2026-12-03 · **Stage:** 0

## Context
The dev laptop has 12 GB RAM (≈10 GB usable) and no GPU, and also runs Windows, a browser and an editor. Neo4j and Elasticsearch are JVM apps that size their heap from *host* RAM by default.

## Decision
- Every Compose service has `deploy.resources.limits.memory`.
- Neo4j's heap (512m) and page cache (256m) are pinned explicitly to fit its 1 GB limit.
- Postgres has no profile (always on). Neo4j is profile `graph`; app services will be profile `app` (Stage 5); Elasticsearch profile `search` (Stage 6).
- During development, run the app code natively and only the databases in Docker.
- **Backup:** Neo4j AuraDB Free (cloud) instead of the local container. Only `NEO4J_URI/USER/PASSWORD` change.

## Alternatives
- **No limits** — one JVM can eat several GB and make the laptop swap.
- **Separate compose files per stage** — duplication. Profiles do the same thing in one file.

## Consequences
+ Postgres-only dev ≈ 0.5 GB; the full stack ≈ 3.2 GB.
− If a limit is too low the container is OOM-killed (exit code 137). Raise the limit, don't remove it.
