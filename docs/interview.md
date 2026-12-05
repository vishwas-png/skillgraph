# Interview prep

> Answers point at files. Only claim what's built: each answer is marked with the stage that makes it true.

## STAR stories (from real bugs and trade-offs in this repo)

_Added as they happen, built from the "What broke" entries in LEARNING.md. None are invented._

| # | Title | Stage | Situation → Task → Action → Result |
|---|---|---|---|
| 1 | Docker wouldn't start on my laptop | 0 | **S:** Docker Desktop failed with "WSL2 is unable to start", so I couldn't run the DBs to verify the schema. **T:** Get the local stack running without reinstalling everything. **A:** Read the error chain, then checked disk space (C: had 0 MB free; WSL's VM disk lives there) and the hypervisor (`HypervisorPresent = False`). I cleared package caches and turned on AMD SVM in the BIOS. **R:** Docker started, and the schema check passed (23/0). Lesson: check resources first, and I put memory limits and profiles in `compose.yaml` to keep the stack small. (LEARNING.md → Stage 0 → What broke #1) |

## Standard questions

### Why three databases? Which would you drop first? *(design: Stage 0)*
Each one serves a different access pattern. Postgres handles transactional facts with constraints, Neo4j handles weighted multi-hop "related skill" traversal, and Elasticsearch (Stage 6) handles search relevance. Only Postgres is a source of truth. The others are rebuilt from it (`docs/data-model.md`). **I'd drop Elasticsearch first** (Postgres full-text + pgvector cover it), then Neo4j (a recursive CTE over a `skill_relations` table works at this size). ADRs 001 and 002.

### How do Postgres and Neo4j stay consistent? What if the worker crashes mid-batch? *(design: Stage 0, code: Stage 3)*
Transactional outbox (ADR 003). The resume and its `graph_outbox` row commit in one Postgres transaction. The worker claims due rows with `FOR UPDATE SKIP LOCKED`, reads the entity's current state, and applies idempotent `MERGE`s. If it crashes, the claim's transaction rolls back, the rows stay `pending`, and the next run re-applies them. That's safe because MERGE is idempotent and rows are state-based, so a replay never applies stale data.

### Why doesn't the LLM compute the score? How do you know it's fair? *(ADR 004)*
Determinism, auditability and prompt-injection resistance. The formula is a pure function with property tests. "Fair" is a measurable claim: compare it with human ratings on a small labelled set (Spearman correlation). *Not done yet, so don't claim it.*

### How do you handle bad LLM JSON, timeouts, cost and prompt injection? *(Stage 2)*
_To be written when Stage 2 is built._

### How does JWT auth work? How would you revoke a token? *(Stage 1)*
_To be written when Stage 1 is built._

### How do you test code that calls an LLM? *(ADR 005, Stage 2)*
Every call goes through `LLMClient`. Tests use `FakeLLMClient` (deterministic, offline, free). Real-model quality is measured separately on a hand-labelled golden set.

### How would you scale to 1M resumes? Where's the bottleneck? *(talking points)*
The LLM call: it's slow, costly and rate-limited. Fixes: a queue for extraction (the API returns 202 and a worker processes it), cache extraction by content hash, a smaller/cheaper model for easy docs, then batched `UNWIND` writes to Neo4j, Postgres read replicas, keyset pagination instead of offset, rate limiting, and observability (structured logs with request ids, metrics, tracing).

### Walk me through the classifier results. Why macro-F1? How did you avoid leakage? *(Stage 7)*
_To be written from real results in Stage 7. No numbers until they exist._

### What would you do differently with more time?
_Fill in honestly at the v1 checkpoint._
