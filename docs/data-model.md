# Data model

> Tables live in `apps/api/migrations/001_init.sql`, graph constraints in `apps/api/src/graph/constraints.cypher`. The schema tests are in `apps/api/tests/schema/001_init.test.sql`.

## Why Postgres is the source of truth

- **Transactions.** A resume, its skills and its outbox row commit together or not at all.
- **Constraints the DB enforces for us.** Unique emails, unique skill names, foreign keys, CHECKs on score/level/years, and composite FKs that stop a match mixing two users' data.
- **Backups and tooling** are mature, and SQL lets us report on anything.
- **Neo4j is derived.** Every node and `HAS`/`REQUIRES` edge can be rebuilt by replaying `resume_skills` and `job_skills`. Losing Neo4j costs availability, never data. (The curated `RELATED_TO` edges come from `related-skills.json` in git, so they can be rebuilt too.)

## ER diagram (Postgres)

```mermaid
erDiagram
    users ||--o{ resumes : owns
    users ||--o{ jobs : owns
    users ||--o{ match_results : owns
    resumes ||--o{ resume_skills : lists
    jobs ||--o{ job_skills : requires
    skills ||--o{ resume_skills : ""
    skills ||--o{ job_skills : ""
    resumes ||--o{ match_results : ""
    jobs ||--o{ match_results : ""

    users { uuid id PK
            text email UK "lowercase"
            text password_hash
            timestamptz created_at }
    resumes { uuid id PK
              uuid user_id FK
              text title
              text source "pdf | text"
              text raw_text
              timestamptz created_at }
    jobs { uuid id PK
           uuid user_id FK
           text title
           text company "nullable"
           text description
           text category "nullable, stage 7"
           timestamptz created_at }
    skills { bigint id PK
             text name UK "normalised" }
    resume_skills { uuid resume_id PK,FK
                    bigint skill_id PK,FK
                    text level "nullable"
                    numeric years "nullable" }
    job_skills { uuid job_id PK,FK
                 bigint skill_id PK,FK
                 boolean required }
    match_results { uuid id PK
                    uuid user_id FK
                    uuid resume_id FK
                    uuid job_id FK
                    numeric score "0..1"
                    jsonb breakdown
                    text explanation "nullable"
                    boolean graph_available
                    timestamptz created_at }
    graph_outbox { bigint id PK
                   text entity "resume | job"
                   uuid entity_id "no FK"
                   text status "pending | done | failed"
                   int attempts
                   text last_error
                   timestamptz next_run_at }
```

## Tables

| Table | Key | Notes |
|---|---|---|
| `users` | `id uuid` | `email` is UNIQUE, and a CHECK makes it lowercase so case tricks can't create duplicates. The duplicate-email error is caught as SQLSTATE `23505` (no check-then-insert race). |
| `resumes` | `id uuid` | `UNIQUE (id, user_id)` exists only so `match_results` can reference `(id, user_id)`. Index `(user_id, created_at DESC)` serves "list mine, newest first". |
| `jobs` | `id uuid` | Same shape as resumes. `category` is nullable (Stage 7 classifier, optional). |
| `skills` | `id bigint identity` | One row per **canonical** name. The CHECK `name = lower(name)` rejects un-normalised names at the DB. |
| `resume_skills` | `(resume_id, skill_id)` | Junction table. `level`/`years` live here because they describe *this person's* skill, not the skill itself. Extra index on `skill_id` for reverse lookups. |
| `job_skills` | `(job_id, skill_id)` | `required` true → weight 2, false → weight 1. |
| `match_results` | `id uuid` | A snapshot. `score numeric(5,4)` with CHECK 0..1. `breakdown jsonb` holds display-only data. Composite FKs `(resume_id, user_id)` and `(job_id, user_id)` make a cross-user match impossible at the DB level. |
| `graph_outbox` | `id bigint identity` | No FK on `entity_id` on purpose (see below). Stage 6 (migration 002) adds `target` (`graph` \| `search`): one row per store, so each syncs independently. Partial index on `(target, next_run_at) WHERE status = 'pending'`. |
| `schema_migrations` | `filename` | Created by the Stage 1 migration runner, not by a migration. |

### Delete behaviour
- Deleting a **user** cascades to everything they own.
- Deleting a **resume/job** cascades to its skill links and its matches. Its `graph_outbox` rows **stay**. The Stage 1/3 delete route enqueues one more outbox row, and the worker sees "entity not in Postgres any more" and runs `DETACH DELETE` on the node in Neo4j.
- Deleting a **skill** that is still in use is **refused** (`ON DELETE RESTRICT`). Skills are shared across users.

### Outbox semantics (state-based, not event-based)
An outbox row means "entity X changed, make Neo4j match Postgres for X". It does **not** carry the change itself. The worker reads X's *current* state from Postgres:
- X exists → replace its node's edges in one Neo4j transaction (`UNWIND` + `MERGE`).
- X is gone → `DETACH DELETE` its node.

Replaying a row twice gives the same result (idempotent), and old rows can never apply stale data. That's why the table needs no `op` or `payload` column.

### `breakdown` jsonb shape (written by `computeMatchScore`, Stage 3)
```json
[
  { "skill": "kubernetes", "required": true, "weight": 2,
    "match": "missing", "credit": 0, "via": null },
  { "skill": "javascript", "required": true, "weight": 2,
    "match": "related", "credit": 0.6, "via": "typescript" },
  { "skill": "python", "required": false, "weight": 1,
    "match": "exact", "credit": 1, "via": null }
]
```
Sorted by biggest gap first (`weight × (1 − credit)` descending). `score = Σ(weight × credit) / Σ(weight)`.

## Graph model (Neo4j)

```mermaid
flowchart LR
    C(["Candidate {resume_id}"]) -- "HAS {level, years}" --> S1(["Skill {name: 'typescript'}"])
    J(["Job {job_id}"]) -- "REQUIRES {required}" --> S2(["Skill {name: 'javascript'}"])
    S1 -- "RELATED_TO {weight: 0.8}" --- S2
```

| Element | Key / properties | Constraint |
|---|---|---|
| `(:Skill)` | `name` (same canonical name as `skills.name`) | `skill_name_unique` |
| `(:Candidate)` | `resume_id` (= `resumes.id`) | `candidate_resume_id_unique` |
| `(:Job)` | `job_id` (= `jobs.id`) | `job_job_id_unique` |
| `-[:HAS {level, years}]->` | Candidate → Skill | — |
| `-[:REQUIRES {required}]->` | Job → Skill | — |
| `-[:RELATED_TO {weight}]-` | Skill — Skill, weight in (0, 1], curated | Stored once, queried **undirected** |

**What lives where:** Postgres holds everything. Neo4j holds only ids, skill names and edges, with no resume text and no emails. So the graph contains no personal data beyond opaque UUIDs.

**Why `Candidate` is keyed by `resume_id` and not `user_id`:** one user can upload several resumes (e.g. backend vs ML versions), and each one is a separate skill set.

## Search indices (Elasticsearch, Stage 6, optional)

Derived data only: `apps/api/src/search/reindex.ts` rebuilds both indices from Postgres and `knowledge.json`.

| Index | Fields | Written by |
|---|---|---|
| `skillgraph-jobs` | `user_id` keyword (filter), `title`/`description`/`skills` text (BM25), `vector` dense_vector 384, cosine (HNSW) | outbox worker (`target = 'search'`), `reindex.ts` |
| `skillgraph-knowledge` | `skill` keyword, `title`/`text` text, `vector` dense_vector 384 | `reindex.ts` (from `apps/api/src/search/knowledge.json`) |

Document id = the job's UUID / the note's id, so every write is an idempotent upsert. Search results are always re-checked against Postgres before they are shown.
