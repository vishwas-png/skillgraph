# SkillGraph

Match a resume to a job description. An LLM extracts skills as schema-validated JSON, a Neo4j skill graph gives partial credit for related skills, and a deterministic formula in code computes the score. The LLM only explains it.

> **Status:** Stage 4 done (Next.js frontend). See `LEARNING.md` → Progress log.

![Match result](docs/screenshots/match-result.png)

## Architecture

```mermaid
flowchart LR
    W[Next.js] --> A[Express API]
    A --> P[(PostgreSQL<br/>source of truth)]
    A --> N[(Neo4j<br/>skill graph)]
    A --> M[FastAPI ML] --> L[LLM: Groq / Fake]
    A -. outbox worker .-> N
```

More detail: [`docs/architecture.md`](docs/architecture.md) · [`docs/data-model.md`](docs/data-model.md) · [`docs/api.md`](docs/api.md) · [`docs/decisions/`](docs/decisions/)

## Quickstart (Stage 0)

Requirements: Docker Desktop, Git Bash.

```bash
cp .env.example .env                          # defaults work for local dev
docker compose up -d --wait                   # Postgres only  (~512 MB)
docker compose --profile graph up -d --wait   # + Neo4j        (~1 GB more)
bash scripts/stage0-check.sh                  # apply schema to a throwaway DB + run schema tests
docker compose --profile graph down           # stop (data kept in named volumes)
```

Neo4j browser: http://localhost:7474 (user `neo4j`, password from `.env`).

### Low on RAM?
- Start only what you need: no profile = Postgres only. Add `--profile graph` from Stage 3.
- **Neo4j AuraDB Free** works as a backup: create an instance at console.neo4j.io, put its `neo4j+s://…` URI and password in `.env`, and skip `--profile graph`.
- Cap Docker Desktop's WSL VM in `%UserProfile%\.wslconfig`:
  ```ini
  [wsl2]
  memory=5GB
  ```
  Then run `wsl --shutdown` and restart Docker Desktop.

## Repo layout
```
apps/api/      Express + TS API (migrations/, src/, tests/)
apps/web/      Next.js frontend (Stage 4)
services/ml/   FastAPI skill extraction + classifier (Stages 2, 7)
docs/          architecture, data model, API, ADRs, interview prep
infra/         container init scripts
scripts/       dev/check scripts
```

## API (Stage 1)

```bash
cp .env.example .env            # then set JWT_SECRET (see the comment in the file)
docker compose up -d --wait     # Postgres
cd apps/api && npm install
npm run migrate                 # applies migrations/ to DATABASE_URL
npm run dev                     # http://localhost:4000  (try GET /health)
npm test                        # unit + integration tests (uses the skillgraph_test DB)
```

## ML service (Stage 2)

```bash
cd services/ml
python -m venv .venv && .venv/Scripts/pip install -r requirements-dev.txt   # macOS/Linux: .venv/bin/
.venv/Scripts/python -m uvicorn app.main:app --reload --port 8000           # LLM_PROVIDER=fake by default
.venv/Scripts/python -m pytest                                              # tests (no key needed)
.venv/Scripts/python scripts/eval_golden.py                                 # after you label golden/
```
Use Groq: set `LLM_PROVIDER=groq`, `GROQ_API_KEY` and `GROQ_MODEL` in `.env` (load it into your shell first).
