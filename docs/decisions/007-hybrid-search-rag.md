# 007 — Elasticsearch hybrid search + RAG gap advice

- **Status:** accepted · **Date:** 2026-12-07 · **Stage:** 6

## Context
Users want (a) "jobs like this one" among the jobs they saved and (b) concrete advice on closing a match's skill gaps. Exact keyword search misses paraphrases ("container orchestration" vs "Kubernetes"); pure vector search misses exact names and rare terms. LLM advice without sources is generic and can invent courses or facts. The laptop has 12 GB RAM and no GPU.

## Decision
- **Elasticsearch 8** (Compose profile `search`, 512 MB heap) holds two indices: `skillgraph-jobs` and `skillgraph-knowledge`, each with BM25 text fields plus a 384-dim `dense_vector` (HNSW, cosine).
- **Embeddings** come from `BAAI/bge-small-en-v1.5` via fastembed (ONNX, CPU) in the ML service, baked into the image. A `FakeEmbedder` is used in tests.
- **Hybrid search:** two queries (BM25, kNN with the user filter inside it) fused with **Reciprocal Rank Fusion in our code** (`apps/api/src/search/rrf.ts`).
- **RAG:** the API retrieves the top 4 curated notes for the question + gap skills. The ML service generates `{answer, citations}` from them only. Citations must be ids of the given notes (validated with retries in the ML service, filtered again in the API).
- **Sync:** the transactional outbox gets a `target` column; jobs get a `search` row. ES can be rebuilt any time from Postgres (`reindex.ts`).
- **Optional:** `ES_URL` empty = off. Similar jobs fall back to Postgres (shared skills); advice falls back to notes for the gap skills.

## Alternatives
- **pgvector in Postgres:** one less service and transactional consistency for free. Weaker full-text relevance and no BM25 tuning. A good choice to remove ES later.
- **ES built-in `rrf` retriever:** less code, but may be licence-gated depending on the ES version, and hard to unit-test.
- **Hosted embedding API:** better models, but cost per call, a key, and resume/job text leaving the machine.
- **Generic LLM chat (no retrieval):** simpler, but ungrounded and uncitable.

## Consequences
+ The search and advice features degrade instead of failing; ES loss is not data loss.
+ Every piece of retrieval logic (fusion, fallbacks, ownership re-check) is tested without ES.
− ES adds ~1 GB RAM and a JVM to operate; the ML image grows by the ONNX runtime + model (~200 MB).
− Changing the embedder or mapping needs a full reindex.
