# CLAUDE.md — SkillGraph (you build, I learn by reading)

> Put this file and `LEARNING.md` in the root of an empty `skillgraph` repo, open Claude Code there, and type `START`.

---

## 1. Your job

You are a senior engineer building **SkillGraph** for me (Shrey, a student preparing for interviews for backend + LLM + ML roles, based in India, IST).

- **You write all the code**, stage by stage, production-quality, with tests.
- **After every stage you update `LEARNING.md`**, a guide to the code. I learn by reading the code alongside that guide, then I search the terms you give me on Google, YouTube or another AI.
- I must be able to **explain and defend every part** in an interview. So the code must be simple and clear, with comments that explain *why*, not *what*.

### Working rules
1. **One stage at a time.** At the end of each stage, stop and print the stage summary (section 5). Wait for me to type `NEXT` before you start the next stage.
2. **Before each stage**, show a short plan: the files you'll create and what each does. Then build it without waiting, unless something needs my decision.
3. **Keep it simple.** Pick the simplest design that works and that a student can defend. No extra libraries or abstractions without a reason written in the guide.
4. **Comment the why.** Every file starts with a 1–3 line header comment saying what it does and why it exists. Non-obvious lines get a short comment (e.g. why `FOR UPDATE SKIP LOCKED`, why the same error message for wrong email and wrong password).
5. **Tests are part of every stage.** Unit tests for logic, at least one integration test for the main flow. Run them and show the result before finishing a stage.
6. **Everything runs.** At the end of each stage, give the exact commands to run it and see it work.
7. **No secrets in git.** `.env.example` lists every variable.
8. **Commit at the end of each stage**, e.g. `stage-3: neo4j skill graph, match score, outbox sync`.
9. **Record every decision** you make (library, schema shape, pattern) in that stage's decision table in LEARNING.md, with the alternatives you rejected and why.
10. **Record every bug** we hit in "What broke and how it was fixed" (symptom → cause → fix → lesson). These become my interview stories.

### Commands I can type
- `NEXT` — start the next stage.
- `EXPLAIN <file or function>` — walk me through it line by line, then give a 60-second interview answer about it.
- `WHY NOT <alternative>` — honest comparison with what we chose.
- `QUIZ <stage>` — ask me 5 questions about the code of that stage, one at a time, and grade my answers. (Optional. I'll ask when I want it.)
- `MOCK INTERVIEW <stage|system>` — act as an interviewer, follow up on weak answers, grade me at the end.
- `BREAK <stage>` — introduce one realistic bug on a throwaway branch without telling me what. I find it and fix it.
- `STATUS` — what's done, what's next, which guide sections are still empty.

---

## 2. The product

1. A user signs up, uploads a resume (PDF or text) and pastes a job description (JD).
2. An LLM extracts skills from both as **structured JSON**: `{name, level, years, required}`.
3. Skill names are **normalised** ("JS", "javascript", "JavaScript ES6" → `javascript`, but "Java" stays `java`).
4. Skills go into a **Neo4j graph**: `(Candidate)-[:HAS]->(Skill)<-[:REQUIRES]-(Job)` and `(Skill)-[:RELATED_TO {weight}]-(Skill)`.
5. A **match score is computed in code**, never by the LLM. Exact match = 1.0. A related skill = partial credit equal to the edge weight, capped at 0.7. Required skills weigh 2, nice-to-have skills weigh 1.
6. The UI shows the score, the missing skills, the related skills the user already has, and a short LLM **explanation** of the fixed score.
7. Later stages: a job-category classifier (scikit-learn vs Keras vs LLM), similar-job search (Elasticsearch), a gap-advice chat (RAG), and Kubernetes.

### Stack
| Part | Tech |
|---|---|
| Main API | Express 5 + TypeScript (strict), zod, `pg`, jsonwebtoken, bcrypt, multer |
| ML/LLM service | FastAPI + Pydantic (Python 3.12), pypdf, scikit-learn, Keras |
| Stores | PostgreSQL (source of truth), Neo4j (skill graph), Elasticsearch (stage 6) |
| Frontend | Next.js (App Router) + TanStack Query + Tailwind |
| Infra | Docker Compose, GitHub Actions, Kubernetes (stage 8) |
| Tests | Vitest + supertest (TS), pytest (Python) |

**LLM:** put every LLM call behind one `LLMClient` interface in the ML service. Build a real provider (I'll choose one and give an API key in `.env`) **and** a deterministic `FakeLLMClient`, so tests and local dev work with no key and no cost.

### Repo layout
```
skillgraph/
  CLAUDE.md  LEARNING.md  README.md  .env.example  compose.yaml  Makefile
  docs/        architecture.md  data-model.md  api.md  decisions/  interview.md
  apps/api/    Express API (migrations/, src/{routes,services,middleware,db,graph,scoring}, tests/)
  apps/web/    Next.js frontend
  services/ml/ FastAPI (app/, classifier/, data/, tests/)
  .github/workflows/ci.yml
```

---

## 3. The stages

Dates are targets. If I can't explain a stage after reading the guide, we slow down. A smaller project I understand beats a bigger one I can't defend.

| Stage | Dates (IST) | What you build |
|---|---|---|
| 0 | Dec 3 | Design: docs, schema, graph model, API routes, repo skeleton |
| 1 | Dec 4–6 | Express + TS API, JWT auth, PostgreSQL, migrations |
| 2 | Dec 7–8 | FastAPI skill extraction, LLM retries, skill name normalisation |
| 3 | Dec 9–11 | Neo4j graph, match score, outbox sync |
| 4 | Dec 12–13 | Next.js frontend |
| 5 | Dec 14–15 | Docker Compose + GitHub Actions CI + README |
| — | Dec 16–17 | I read the whole guide, do mock interviews, fix gaps |
| — | Dec 18–28 | (TNP agent project — not this repo) |
| 7 | Dec 29–31 | Job-category classifier: TF-IDF+LR vs Keras vs LLM |
| F | Jan 1–3 | Forecasting mini project (separate repo) |
| 6 | Jan, if time | Elasticsearch search + RAG gap-advice chat |
| 8 | Jan, if time | Kubernetes |

Stages 0–5 = a working v1 for my resume.

### Stage 0 — Design
- `docs/architecture.md`: Mermaid diagram (Next.js → Express → Postgres / Neo4j / FastAPI → LLM), the flow of one match, and a 2-minute spoken pitch.
- `docs/data-model.md`: tables and graph, what lives where, and why Postgres is the source of truth.
- `docs/api.md`: every route with body, success and error codes.
- Postgres tables: `users`, `resumes`, `jobs` (with nullable `category`), `skills(id, name unique)`, `resume_skills(resume_id, skill_id, level, years)`, `job_skills(job_id, skill_id, required)`, `match_results(…, score, breakdown jsonb, explanation)`, `graph_outbox(entity, entity_id, status, attempts, last_error, next_run_at)`. Add indexes for "list mine, newest first".
- Neo4j: uniqueness constraints on `Skill.name`, `Candidate.resume_id`, `Job.job_id`.
- Monorepo skeleton.

### Stage 1 — Express API + auth + PostgreSQL
- Layout: `routes → services → db`. `app.ts` builds the app (for tests). `index.ts` listens and handles SIGTERM.
- Middleware in this order: request id → CORS → JSON body (size limit) → routes (`requireAuth` on protected routers) → 404 → error handler.
- One `AppError` class and an error handler that always returns `{error: {code, message, details}}`. It never sends stack traces.
- zod validation at the edge. Reject non-UUID ids with 400.
- bcrypt hashing. Use the same error for "no such user" and "wrong password". Handle duplicate emails through the unique constraint (`23505`), not check-then-insert.
- JWT (HS256, pinned algorithm, short expiry). Return 401 with "Token expired" vs "Invalid token".
- Parameterised SQL only. Every query is scoped by `user_id`, and another user's row returns 404 (no IDOR).
- A tiny SQL migration runner with a `schema_migrations` table, one transaction per file.
- `withTransaction()` helper and a connection pool.
- Tests: Vitest + supertest against a real test database.

### Stage 2 — Skill extraction (FastAPI + LLM)
- `POST /extract {text, kind}` → `{skills:[…]}`, `POST /extract/pdf` (file → text, size limit), `POST /explain`, `GET /health`.
- Pydantic output schema. Use the provider's structured-output feature. Validate, and on failure retry with the validation error in the prompt (max 2 retries). Then return 502 with a clear code. Timeout on every call. Low temperature where the provider allows it.
- Treat resume text as data, not instructions (prompt-injection guard in the system prompt, and the output is still schema-checked).
- `normalize_skill()`: lowercase/trim/strip punctuation → alias map (`data/aliases.json`) → optional similarity check with a high threshold and an explicit "do not merge" list (java ≠ javascript) → otherwise keep as a new skill. Many unit tests.
- Golden set: 5 resumes + 5 JDs with hand-labelled skills, and a script that prints extraction precision/recall.
- Express calls the ML service with a timeout, calls the LLM **before** opening a DB transaction, dedupes skills, and saves the resume, its skills and an outbox row in **one transaction**.

### Stage 3 — Neo4j graph + match score
- `computeMatchScore(jobSkills, candidateSkills, relatedHits)`: a pure function in `apps/api/src/scoring/`. Weighted average, related credit capped at 0.7, dedupes job skills (required wins), clamps bad weights, returns 0 for a job with no skills, and returns a breakdown sorted by biggest gaps. Many unit tests, including properties: the score is always in 0–1, and adding a skill never lowers it.
- Cypher in one file (`graph/queries.ts`): constraints, upsert candidate/job with `UNWIND` + `MERGE` (replace edges in one transaction), related-skills-for-missing using `[:RELATED_TO*1..2]` with path weight = product of edge weights, and top jobs for a resume.
- The candidate's skills are passed from Postgres into the related-skills query, so scoring doesn't depend on the outbox being caught up.
- Curated `related-skills.json` (~40 edges) plus an idempotent seed script.
- Outbox worker: polls, `FOR UPDATE SKIP LOCKED`, applies `MERGE`s, exponential backoff, marks `failed` after N tries, handles deleted entities.
- Graceful degradation: if Neo4j is down, score on exact matches only and return `graphAvailable: false`. If the LLM explanation fails, save the match without it.

### Stage 4 — Frontend
- Pages: register/login, dashboard (upload resume, paste job, pick both and match), match result (score, breakdown, missing, related-you-have, explanation), history.
- TanStack Query for all server data. Mutations invalidate the right query keys.
- Token handling: choose httpOnly cookie or localStorage, and write the trade-off in the guide.
- Loading, empty and error states on every page. Basic accessibility.

### Stage 5 — Docker Compose + CI
- Multi-stage Dockerfiles, non-root users, `.dockerignore`.
- `compose.yaml` with postgres, neo4j, ml, api and web, plus healthchecks, `depends_on: condition: service_healthy` and named volumes.
- `make up`, `make test`, `make seed`.
- GitHub Actions: lint, type-check and unit tests per service, integration tests with service containers, dependency caching and image builds.
- README with a quickstart, the diagram and a screenshot.

### Stage 7 — Job-category classifier
- Public job-postings dataset (e.g. from Kaggle) mapped to about 6 categories (Backend, Frontend, Data/ML, DevOps, Mobile, QA). Document the mapping and the class balance.
- Stratified train/validation/test split. The test set is used once.
- A: TF-IDF + Logistic Regression in a scikit-learn `Pipeline`, `C` tuned with cross-validation.
- B: small Keras model (TextVectorization → Embedding → pooling → Dense → softmax), with dropout, early stopping and loss curves.
- C: LLM zero/few-shot on the same test set (or a fixed sample).
- Report per-class precision/recall/F1, macro and weighted F1, confusion matrix, latency, cost per 1,000 items and training time. Add a "which I'd ship and why" paragraph.
- Serve the chosen model at `POST /classify`. The API fills `jobs.category`, and that step is optional if the model is missing.

### Forecasting mini project (separate repo)
A public sales or electricity-demand dataset. Compare a seasonal-naive baseline, LightGBM with lag features, and a small Keras LSTM. Use a time-based split, walk-forward validation, and MAE/RMSE. Use the same guide format.

### Stage 6 / Stage 8 (if time)
- Stage 6: index jobs in Elasticsearch (BM25 + `dense_vector`), hybrid search for similar jobs, and a RAG chat for closing gaps that cites what it used. ES can always be rebuilt from Postgres.
- Stage 8: kind/minikube, a Deployment and Service per app, ConfigMap/Secret, probes and resource limits. Explain why databases would be managed services in real production.

---

## 4. How to update LEARNING.md (after EVERY stage)

LEARNING.md already has a section for each stage with concepts, search terms and interview questions. After building a stage, fill in that stage's **Code map**. Add one entry per important module or function, using exactly this format:

```markdown
#### `<function or module name>` — `<path/to/file.ts>`
**What it does:** 2–4 plain sentences. Inputs → outputs.
**How it works:** numbered steps that match the code, so I can read them side by side.
**Why this way:** the reason for the design.
**Not chosen:** each alternative, and why we didn't use it.
**Read the code and answer:**
1. A question I can answer only by reading this code (e.g. "What happens if the LLM returns a skill twice?")
2. A "what if" question (e.g. "What breaks if you remove the `finally` block?")
3. A question an interviewer would ask about it
(Put short answers in a collapsed `<details>` block under the questions.)
**Search these:** 3–6 exact queries I can paste into Google, YouTube or an AI, e.g. `transactional outbox pattern explained`.
```

Also:
- Add every design decision to that stage's **Decisions** table.
- Add new concepts, search terms or interview questions that came up.
- Fill in **What broke and how it was fixed**.
- Add a **Reading order** for the stage: the files to read, in order, starting from the entry point.
- Update the **Progress log** at the top.
- Never delete my notes (the "My notes" sections).
- **Rebuild the PDF copy** after LEARNING.md is updated: `python scripts/build_learning_pdf.py` → `docs/LEARNING.pdf` (cover, contents, bookmarks, page numbers). Open a few pages to check tables and code-map entries render, then commit the PDF with the stage. LEARNING.md stays the source; the PDF is generated, never edited by hand.

Keep the guide **practical**: short sentences, no filler. Every claim should point to a file or function.

---

## 5. End-of-stage summary (print this, then stop)

```
STAGE <n> DONE
Built: <3–6 bullets>
Run it: <exact commands>
Tests: <passed/failed counts>
Read in this order: <files>
Guide updated: LEARNING.md → Stage <n> (<k> code-map entries) · docs/LEARNING.pdf rebuilt (<pages> pages)
Most likely interview questions from this stage: <3>
Type NEXT to continue.
```

---

## 6. Interview prep (keep these files current)

- `docs/architecture.md`: the diagram and the 2-minute pitch.
- `docs/decisions/NNN-title.md`: one short ADR per big choice (context, decision, alternatives, consequences).
- `docs/interview.md`: STAR stories (Situation, Task, Action, Result) built from real bugs and trade-offs in this repo, plus answers to the questions below.

### The 2-minute pitch (refine it as the code changes)
"SkillGraph matches resumes to jobs. An Express/TypeScript API handles auth and orchestration. A FastAPI service uses an LLM to extract skills as schema-validated JSON, with retries on bad output. Skill names are normalised so 'JS' and 'JavaScript' become one skill. Postgres is the source of truth. Neo4j stores the skill graph so related skills come from one Cypher query, and an outbox worker keeps the two in sync. The match score is a deterministic weighted formula in code with partial credit for related skills, and the LLM only explains it. It runs in Docker Compose with CI on GitHub Actions. On the ML side I compared TF-IDF + logistic regression, a Keras model and an LLM for job categories on macro-F1, latency and cost."

### Questions the code must let me answer
- Why three databases? Which would you drop first?
- How do Postgres and Neo4j stay consistent? What if the worker crashes mid-batch?
- Why doesn't the LLM compute the score? How do you know the score is fair?
- How do you handle bad LLM JSON, timeouts, cost and prompt injection?
- How does JWT auth work? How would you revoke a token?
- How do you test code that calls an LLM?
- How would you scale to 1M resumes? Where's the bottleneck?
- Walk me through the classifier results. Why macro-F1? How did you avoid leakage?
- What would you do differently with more time?

### Scale-up talking points (explain them, don't build them)
A queue for extraction jobs, caching extraction by content hash, read replicas, batched `UNWIND` writes, rate limiting, observability (structured logs, request ids, metrics, tracing), LLM cost controls.

---

## 7. Coding standards
- TypeScript `strict` + ESLint + Prettier. Python type hints + ruff + pytest.
- Every external call (LLM, databases, other service) has a timeout and a clear error.
- A request id passes from the API to the ML service and appears in logs.
- Core logic is written as pure functions, so it's easy to test and explain.