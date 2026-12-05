# Architecture

> What talks to what, the life of one match, and the 2-minute pitch. Update this whenever the code changes the picture.

## System diagram

```mermaid
flowchart LR
    U[User / browser] --> W[Next.js web<br/>apps/web]
    W -- "REST + JWT" --> A[Express API<br/>apps/api]
    A -- "SQL (source of truth)" --> P[(PostgreSQL)]
    A -- "Cypher: related skills" --> N[(Neo4j<br/>skill graph)]
    A -- "HTTP + timeout<br/>X-Request-Id" --> M[FastAPI ML service<br/>services/ml]
    M -- "LLMClient<br/>(Groq or Fake)" --> L[LLM provider]
    O[Outbox worker<br/>inside API process] -- "poll graph_outbox<br/>FOR UPDATE SKIP LOCKED" --> P
    O -- "MERGE (idempotent)" --> N
    A -. "stage 6" .-> E[(Elasticsearch)]
```

**Ownership rules**
- **Postgres** owns every fact (users, resumes, jobs, skills, matches). If Neo4j or Elasticsearch is lost, we rebuild them from Postgres.
- **Neo4j** holds a *copy* of who-has-which-skill plus the curated `RELATED_TO` edges. Its one job is "which skills I have are related to the skills I'm missing".
- **The ML service** is stateless. It turns text into skills and writes explanations. It never touches a database.
- **The LLM** never computes the score. It only extracts skills (validated against a schema) and explains a score the code already computed.

## Flow of one match (`POST /matches {resumeId, jobId}`)

1. **Auth.** `requireAuth` verifies the JWT (HS256 only) and sets `req.userId`.
2. **Validate.** zod checks that both ids are UUIDs (400 if not).
3. **Load from Postgres**, scoped by `user_id`: the resume's skills and the job's skills. If either row belongs to someone else, the user gets 404 ("not yours" looks the same as "doesn't exist").
4. **Ask Neo4j** for related skills: for each missing job skill, which of *the candidate's skills (passed in from Postgres)* reach it within 1–2 `RELATED_TO` hops, with path weight = product of edge weights. We pass the skills in, so the answer doesn't depend on the outbox having caught up.
   - Neo4j down → `relatedHits = []`, `graphAvailable = false`, and we carry on.
5. **Score in code.** `computeMatchScore(jobSkills, candidateSkills, relatedHits)` is a pure function. Exact = 1.0, related = edge weight capped at 0.7, required × 2, nice-to-have × 1, weighted average in 0–1.
6. **Explain.** `POST ml/explain` with the *already fixed* score and breakdown, under a timeout. If it fails, `explanation = null`.
7. **Save** one `match_results` row (score, breakdown jsonb, explanation, graph_available) and return **201**.
8. The frontend invalidates the `['matches']` query, so history refreshes.

### Flow of one resume upload (`POST /resumes`)
1. multer reads the file (size limit) → the ML service returns `/extract/pdf` text → `/extract` returns skills (normalised names, schema-validated).
2. **The LLM call happens before the DB transaction opens.** A slow LLM never holds a Postgres connection or row locks.
3. One transaction: insert the resume, upsert skills (`ON CONFLICT (name)`), insert `resume_skills`, insert a `graph_outbox` row. All of it commits, or none of it does.
4. The outbox worker later `MERGE`s the `Candidate` node and its `HAS` edges into Neo4j.

## Runtime on a 12 GB laptop

| Service | Memory limit | Compose profile | When you need it |
|---|---|---|---|
| postgres | 512 MB | *(none, always on)* | Every stage |
| neo4j | 1 GB (heap 512m + page cache 256m) | `graph` | Stage 3+ |
| ml | 768 MB | `app` (Stage 5) | Stage 2+ (or run with `uvicorn` locally) |
| api | 384 MB | `app` (Stage 5) | Stage 1+ (or `npm run dev` locally) |
| web | 512 MB | `app` (Stage 5) | Stage 4+ (or `npm run dev` locally) |
| elasticsearch | 1 GB | `search` (Stage 6) | Stage 6 only |

While developing, run only the databases in Docker and the app code natively. That way hot reload is fast and RAM stays low. **If RAM is tight, use Neo4j AuraDB Free** (cloud) instead of the local container: set `NEO4J_URI=neo4j+s://…` in `.env` and don't start the `graph` profile.

## The 2-minute pitch

> SkillGraph matches resumes to jobs. An Express/TypeScript API handles auth and orchestration. A FastAPI service uses an LLM to extract skills as schema-validated JSON, with retries on bad output. Skill names are normalised so "JS" and "JavaScript" become one skill. Postgres is the source of truth. Neo4j stores the skill graph so related skills come from one Cypher query, and an outbox worker keeps the two in sync. The match score is a deterministic weighted formula in code with partial credit for related skills, and the LLM only explains it. It runs in Docker Compose with CI on GitHub Actions. On the ML side I compared TF-IDF + logistic regression, a Keras model and an LLM for job categories on macro-F1, latency and cost.

*(Refine after each stage. Only claim what's built: right now Stage 0 is design only.)*
