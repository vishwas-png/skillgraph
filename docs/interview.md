# Interview prep

> Answers point at files. Only claim what's built: each answer is marked with the stage that makes it true.

## STAR stories (from real bugs and trade-offs in this repo)

_Added as they happen, built from the "What broke" entries in LEARNING.md. None are invented._

| # | Title | Stage | Situation → Task → Action → Result |
|---|---|---|---|
| 1 | Docker wouldn't start on my laptop | 0 | **S:** Docker Desktop failed with "WSL2 is unable to start", so I couldn't run the DBs to verify the schema. **T:** Get the local stack running without reinstalling everything. **A:** Read the error chain, then checked disk space (C: had 0 MB free; WSL's VM disk lives there) and the hypervisor (`HypervisorPresent = False`). I cleared package caches and turned on AMD SVM in the BIOS. **R:** Docker started, and the schema check passed (23/0). Lesson: check resources first, and I put memory limits and profiles in `compose.yaml` to keep the stack small. (LEARNING.md → Stage 0 → What broke #1) |
| 3 | A regex that could never match | 2 | **S:** 3 API tests reported zero extracted skills, while the upload tests passed. **T:** Find why the fake ML client found nothing. **A:** Read the generated pattern: `` `${word}` `` in a template literal is a *backspace* character, not a regex word boundary. Fixed with `String.raw`. Also noticed the passing upload tests never asserted skills. **R:** 52/52 pass; I now check that tests assert the behaviour I care about, not just a 201. (LEARNING.md → Stage 2 → What broke #1) |
| 4 | A database that was "slow" was out of memory | 3 | **S:** Neo4j queries took over a minute; the seed took 2.5 min; graph tests timed out. **T:** Make the graph usable on a 12 GB laptop. **A:** My first move, raising driver timeouts, only hid it. `docker stats` showed 1014 MiB / 1 GiB and 500 % CPU: the JVM was garbage-collecting at the container ceiling, because heap + page cache left no room for off-heap memory. Re-sized it: heap 512m fixed, page cache 128m, limit 1.5G. **R:** ~3 % CPU, graph tests pass in seconds. Lesson: measure the resource before tuning timeouts. **Follow-up (Stage 5):** it came back with the full stack; this time Neo4j was well under its limit but the *host* had 0.5 GB free and was paging, so the JVM's GC thrashed. Real fix: size the heap to the data (256m), cap the container at 2 CPUs, and cut the stack budget to ~2.3 GB. Second lesson: my first diagnosis was incomplete, and I said so. (LEARNING.md → Stage 3 #1, Stage 5 #1) |
| 2 | Test suite 4× faster | 1 | **S:** 35 API tests took 67 s; one test that never touches the DB took 4 s. **T:** Make the feedback loop fast without weakening the tests. **A:** Noticed the time was in the `beforeEach` hook, not the test. Timed `TRUNCATE` (4.4 s) vs `DELETE` (5 ms) on Postgres in Docker on Windows: TRUNCATE recreates and fsyncs table files, which is slow on the WSL2 virtual disk. Switched the reset to `DELETE` (cascading from users). **R:** 67 s → ~17 s, same coverage. (LEARNING.md → Stage 1 → What broke #1) |

## Standard questions

### Why three databases? Which would you drop first? *(design: Stage 0)*
Each one serves a different access pattern. Postgres handles transactional facts with constraints, Neo4j handles weighted multi-hop "related skill" traversal, and Elasticsearch (Stage 6) handles search relevance. Only Postgres is a source of truth. The others are rebuilt from it (`docs/data-model.md`). **I'd drop Elasticsearch first** (Postgres full-text + pgvector cover it), then Neo4j (a recursive CTE over a `skill_relations` table works at this size). ADRs 001 and 002.

### How do Postgres and Neo4j stay consistent? What if the worker crashes mid-batch? *(design: Stage 0, code: Stage 3)*
Transactional outbox (ADR 003). The resume and its `graph_outbox` row commit in one Postgres transaction. The worker claims due rows with `FOR UPDATE SKIP LOCKED`, reads the entity's current state, and applies idempotent `MERGE`s. If it crashes, the claim's transaction rolls back, the rows stay `pending`, and the next run re-applies them. That's safe because MERGE is idempotent and rows are state-based, so a replay never applies stale data.
Code: `apps/api/src/worker/outbox.ts → processOutboxBatch`. Proven by `tests/integration/outbox.test.ts` (retry/backoff, dead-letter after 5, and a SKIP LOCKED test that fails if `SKIP LOCKED` is removed). Scoring doesn't wait for the sync: candidate skills come from Postgres (`matchService.ts`).

### Why doesn't the LLM compute the score? How do you know it's fair? *(ADR 004)*
Determinism, auditability and prompt-injection resistance. The formula is a pure function with property tests. "Fair" is a measurable claim: compare it with human ratings on a small labelled set (Spearman correlation). *Not done yet, so don't claim it.*

### How do you handle bad LLM JSON, timeouts, cost and prompt injection? *(Stage 2)*
- **Bad JSON:** provider structured output (`json_schema`), then Pydantic (`LLMExtraction`, `extra="forbid"`). On failure, retry with the exact validation errors in the prompt, max 2 retries, then 502 `LLM_INVALID_OUTPUT` (`app/extraction.py → call_with_retries`). Groq's own `json_validate_failed` is fed into the same loop.
- **Timeouts:** httpx timeout on the Groq call (→ 504), and `AbortSignal.timeout` on the API's call to the ML service (→ 504 `ML_TIMEOUT`). The LLM runs *before* the DB transaction, so a slow model never holds a connection, and a failure saves nothing (`extraction.test.ts`).
- **Cost:** text capped at 30k chars, temperature 0, at most 3 calls per document, a cheap fast provider. Next steps: cache by content hash, a smaller model for short docs.
- **Prompt injection:** the document is wrapped in `<document>` tags and declared untrusted in the system prompt, fake closing tags are neutralised, output is schema-checked, and the score is computed in code, so an injection can't change it.

### How does JWT auth work? How would you revoke a token? *(Stage 1)*
Login checks the bcrypt hash, then the API signs `{sub: userId, exp}` with HS256 and a ≥32-char secret (`src/auth/jwt.ts`). The client sends `Authorization: Bearer <token>`. `requireAuth` verifies the signature and expiry **with the algorithm pinned** (`algorithms: ["HS256"]`, so `alg: none` and HS512 tokens are rejected: `tests/unit/jwt.test.ts`) and sets `req.userId`. Every query then filters by that id. Expired → 401 "Token expired"; anything else → 401 "Invalid token".
Revocation: JWTs are valid until `exp`, which is the trade-off for being stateless. Options: (1) short access tokens + refresh tokens stored server-side (logout = delete the refresh token); (2) a denylist of token ids (`jti`) in Redis until they expire; (3) a `token_version` column on users, put in the token and checked per request (bump it to log out everywhere). Today we use a 1-hour expiry and no refresh tokens: a deliberate simplification.

### How do you test code that calls an LLM? *(ADR 005, Stage 2)*
Every call goes through `LLMClient` (`services/ml/app/llm/base.py`). Tests use `FakeLLMClient`: scripted mode replays exact outputs (bad JSON, extra fields, then valid) to test the retry loop; keyword mode gives realistic results for API tests. The Groq adapter is tested with `httpx.MockTransport` (request shape, timeout and error mapping) without a network. The API side injects `FakeMl` into `createApp`. Real-model *quality* is a different question, measured with `scripts/eval_golden.py` on hand-labelled documents.

### How would you scale to 1M resumes? Where's the bottleneck? *(talking points)*
The LLM call: it's slow, costly and rate-limited. Fixes: a queue for extraction (the API returns 202 and a worker processes it), cache extraction by content hash, a smaller/cheaper model for easy docs, then batched `UNWIND` writes to Neo4j, Postgres read replicas, keyset pagination instead of offset, rate limiting, and observability (structured logs with request ids, metrics, tracing).

### Walk me through the classifier results. Why macro-F1? How did you avoid leakage? *(Stage 7)*
_To be written from real results in Stage 7. No numbers until they exist._

### What would you do differently with more time?
_Fill in honestly at the v1 checkpoint._

### Where do you store the token, and what attacks does that expose you to? *(Stage 4)*
localStorage (`apps/web/src/lib/token.ts`). Any script on the page can read it, so an XSS bug could steal it; there's no CSRF risk because the browser never sends it automatically. Mitigations: 1 h expiry, React escapes all rendered text, no `dangerouslySetInnerHTML`, and the API verifies every token. In production I'd move to an httpOnly, `SameSite=Lax` cookie (invisible to JS) and add CSRF protection, at the cost of cookie-aware CORS.

### Why TanStack Query instead of `useEffect` + `fetch`? *(Stage 4)*
It gives caching, request de-duplication, loading/error states and retries, and it avoids the race conditions of hand-written effects. All keys live in `lib/queries.ts`; each mutation invalidates exactly what it changed (creating a match writes the result into the cache with `setQueryData` and marks only the history list stale).

### Walk me through your Docker setup and CI. *(Stage 5)*
Three multi-stage Dockerfiles: install with the lockfile first (cached layer), build, then copy only compiled code + production deps into a slim image that runs as a non-root user. Compose runs postgres, neo4j, ml, api and web with healthchecks and `depends_on: service_healthy`; the API runs migrations on start (advisory lock, so replicas are safe); the ML service isn't published to the host. CI on GitHub Actions: parallel lint → type-check → tests per service, the API against real Postgres and Neo4j service containers; then the three images are built with a layer cache.

### BM25 vs vector search — when does each win? Why hybrid? *(Stage 6)*
BM25 wins on exact, rare terms: skill names, acronyms, versions ("kubernetes", "gRPC"). Vectors win on paraphrase and meaning ("container orchestration" ≈ Kubernetes). Each misses what the other catches, so I run both and fuse them with Reciprocal Rank Fusion: score = Σ 1/(60 + rank). It uses only ranks, so the two incomparable score scales don't matter, and it needs no tuning. It's a pure function in `search/rrf.ts` with unit tests. I did it in code rather than with ES's `rrf` retriever because that retriever may need a paid tier depending on the ES version, and it can't be unit-tested.

### Explain your RAG pipeline. How do you stop hallucinations? *(Stage 6)*
1. Take the gaps from the saved match.
2. Retrieve: hybrid search over 35 curated learning notes (question + gap skills), then RRF, then the top 4.
3. Generate: the ML service puts the passages in tagged blocks marked as untrusted data, and asks for JSON `{answer, citations}` using only those passages.
4. Validate: Pydantic forbids extra keys, and every citation must be one of the given ids, otherwise retry with the error (max 2 retries), then 502.
5. The API drops any id it doesn't know and shows titles as sources.

Hallucination controls: grounding, "say it's not covered", citations checked in code, low temperature. The score itself never comes from the LLM.

### How do you keep Elasticsearch in sync with Postgres? *(Stage 6)*
The same transactional outbox as Neo4j, with a `target` column. A job change writes a `graph` row and a `search` row in the same transaction. The worker claims rows with `FOR UPDATE SKIP LOCKED`, reads the job's *current* state, embeds it and upserts by id (idempotent). It backs off on failure and dead-letters after 5 attempts. Targets are independent: an ES outage doesn't touch graph sync (there's a test for that). Reads are re-checked against Postgres, so a stale index can't show deleted or foreign jobs. And `reindex.ts` rebuilds ES from scratch, so losing the index never loses data. In production I'd reindex into a new index and swap an alias for zero downtime.

### Why Elasticsearch and not pgvector? *(ADR 007)*
Honest answer: pgvector would also work and removes a service. I chose ES for proper BM25 relevance (analysers, field boosts) plus kNN in one query engine, and to learn it. ES is optional in this app (it falls back to Postgres), so it's also the first thing I'd drop if I had to cut a database.
