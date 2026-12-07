# SkillGraph

Match a resume to a job description. An LLM extracts skills as schema-validated JSON, a Neo4j skill graph gives partial credit for related skills, and a deterministic formula in code computes the score. The LLM only explains it.

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

> **Status:** v1 done (Stages 0–5) + Stage 6 (hybrid search, RAG gap-advice chat). Study guide: [`LEARNING.md`](LEARNING.md) / [`docs/LEARNING.pdf`](docs/LEARNING.pdf).

![Match result](docs/screenshots/match-result.png)

## Quickstart (Docker, ~2.3 GB RAM)

Requirements: Docker Desktop (Compose v2.20+). No API key needed: the ML service uses a deterministic fake LLM by default.

```bash
cp .env.example .env        # then set JWT_SECRET (32+ random chars; see the comment in the file)
make up                     # or: docker compose --profile app up -d --build --wait
make seed                   # or: docker compose exec api node dist/graph/seed.js   (related-skill edges)
```

Open **http://localhost:3000**, register, add a resume (PDF or text) and a job, then click **Match**.

| Service | URL | Notes |
|---|---|---|
| Web (Next.js) | http://localhost:3000 | |
| API (Express) | http://localhost:4000/health | |
| Neo4j browser | http://localhost:7474 | user `neo4j`, password from `.env` |
| ML (FastAPI) | internal only (`ml:8000`) | the browser never calls it |

**Search + advice chat (Stage 6, +~1 GB RAM):** `make search` starts Elasticsearch too and builds the index (`make reindex` rebuilds it from Postgres any time). Without it, "Similar jobs" ranks by shared skills and the advice chat picks notes by skill name.

Stop with `make down` (data stays in named volumes). Use a real LLM: set `LLM_PROVIDER=groq`, `GROQ_API_KEY` and `GROQ_MODEL` in `.env`, then `make up` again.

## Architecture

```mermaid
flowchart LR
    W[Next.js] --> A[Express API]
    A --> P[(PostgreSQL<br/>source of truth)]
    A --> N[(Neo4j<br/>skill graph)]
    A --> M[FastAPI ML] --> L[LLM: Groq / Fake]
    A -. outbox worker .-> N
    A --> E[(Elasticsearch<br/>optional, Stage 6)]
    A -. outbox worker .-> E
```

One match: the API loads both skill lists from Postgres → asks Neo4j which skills you have are related to the missing ones → `computeMatchScore` (pure function) → the LLM explains the fixed score → the result is saved as a snapshot. If Neo4j is down the score uses exact matches only; if the LLM is down the match is saved without an explanation.

Stage 6: jobs are indexed in Elasticsearch (BM25 text + bge-small embeddings) through the same outbox. "Similar jobs" fuses keyword and vector results with Reciprocal Rank Fusion; the advice chat retrieves curated learning notes for your gaps and the LLM must cite them (citations are validated in code).

More: [`docs/architecture.md`](docs/architecture.md) · [`docs/data-model.md`](docs/data-model.md) · [`docs/api.md`](docs/api.md) · [`docs/decisions/`](docs/decisions/) · [`docs/interview.md`](docs/interview.md)

## Develop without Docker for the apps

```bash
docker compose --profile graph up -d --wait      # Postgres + Neo4j only
cd apps/api && npm install && npm run migrate && npm run seed && npm run dev   # :4000
cd services/ml && python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt \
  && .venv/Scripts/python -m uvicorn app.main:app --reload --port 8000        # macOS/Linux: .venv/bin/
cd apps/web && npm install && npm run dev                                      # :3000
```

## Tests

```bash
make graph      # the API's integration tests use the real skillgraph_test DB and Neo4j
make test       # API (Vitest + supertest), ML (pytest), web (Vitest)
```

CI ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) runs lint, type-check and tests for each service, with Postgres and Neo4j as service containers, then builds the three Docker images.

## Low on RAM?
- Start only what you need: no profile = Postgres only; `--profile graph` adds Neo4j; `--profile app` runs everything.
- **Neo4j AuraDB Free** works as a backup: put its `neo4j+s://…` URI and password in `.env` and skip the local Neo4j.
- Cap Docker Desktop's WSL VM in `%UserProfile%\.wslconfig` (`[wsl2]` then `memory=5GB`), run `wsl --shutdown`, restart Docker Desktop.

## Repo layout
```
apps/api/      Express + TS API (migrations/, src/{routes,services,db,graph,scoring,worker}, tests/)
apps/web/      Next.js frontend
services/ml/   FastAPI skill extraction (+ classifier in Stage 7)
docs/          architecture, data model, API, ADRs, interview prep, LEARNING.pdf, screenshots
infra/         container init scripts
.github/       CI workflow
```
