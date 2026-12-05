# apps/api — Express + TypeScript API

Auth, orchestration and the match score. Built in Stage 1 (auth, CRUD), Stage 2 (calls the ML service) and Stage 3 (graph + scoring + outbox worker).

| Folder | What goes there |
|---|---|
| `migrations/` | Numbered SQL files, applied in order by the migration runner (Stage 1). `001_init.sql` = the full v1 schema. |
| `src/routes/` | HTTP only: parse with zod, call a service, send the response. |
| `src/services/` | Business logic. No `req`/`res`, so it's testable without HTTP. |
| `src/middleware/` | Request id, auth, validation, error handler. |
| `src/db/` | Connection pool, `withTransaction()`, the migration runner. |
| `src/graph/` | Neo4j driver and every Cypher query (`queries.ts`, Stage 3). `constraints.cypher` exists from Stage 0. |
| `src/scoring/` | `computeMatchScore()`, a pure function (Stage 3). |
| `tests/` | Vitest + supertest. `tests/schema/` holds the Stage 0 SQL schema tests. |
