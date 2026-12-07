# API

> Public API = Express (`apps/api`, port 4000). Internal API = FastAPI (`services/ml`, port 8000), called only by Express.
> The **Stage** column says when each route gets built.

## Conventions

- **JSON everywhere**, except `POST /resumes` with a file (multipart).
- **Auth:** `Authorization: Bearer <jwt>` on every route except `/health` and `/auth/*`. The JWT is HS256 with the algorithm pinned on verify, `sub = user id`, and a 15-minute expiry.
- **Ids** in paths are UUIDs. A non-UUID id returns **400** before any SQL runs.
- **Ownership:** every query includes `user_id`. Another user's resource returns **404**, never 403, so ids can't be probed (no IDOR, no existence leak).
- **Request id:** every response has `X-Request-Id`. If the client sends one, we reuse it. The API forwards it to the ML service, and both log it.
- **Lists:** `?limit=` (default 20, max 100) and `?offset=` (default 0), newest first. Response: `{ items: [...], limit, offset }`.
- **Error body, always this shape** (never a stack trace):
  ```json
  { "error": { "code": "VALIDATION_ERROR", "message": "Invalid request body", "details": [ { "path": "email", "message": "Invalid email" } ] } }
  ```
  `details` is `null` when there's nothing to add.

### Status codes we use
| Code | When | `error.code` examples |
|---|---|---|
| 200 | Read / login OK | |
| 201 | Created | |
| 204 | Deleted | |
| 400 | Body/query/path fails zod (bad JSON, missing field, non-UUID id) | `VALIDATION_ERROR` |
| 401 | Missing/bad/expired token; wrong email or password | `UNAUTHORIZED` ("Token expired" / "Invalid token"), `INVALID_CREDENTIALS` |
| 404 | Unknown route, or a resource that doesn't exist **or isn't yours** | `NOT_FOUND` |
| 409 | Unique conflict (email already registered) | `EMAIL_TAKEN` |
| 413 | Body or file too large | `PAYLOAD_TOO_LARGE` |
| 415 | Uploaded file isn't PDF or plain text | `UNSUPPORTED_MEDIA_TYPE` |
| 422 | Valid request, but the content can't be processed (PDF has no extractable text) | `UNPROCESSABLE_DOCUMENT` |
| 500 | Bug. Logged with the request id, generic message to the client | `INTERNAL` |
| 502 | ML service / LLM returned bad output even after retries | `EXTRACTION_FAILED` |
| 503 | ML service unreachable | `ML_UNAVAILABLE` |
| 504 | ML service / LLM timed out | `ML_TIMEOUT` |

> **400 vs 422:** 400 = the *request* is malformed (fails the schema). 422 = the request is well-formed but its *content* can't be used. We keep 422 narrow to make this distinction easy to defend.

---

## Public API (Express)

| Method & path | Stage | Auth |
|---|---|---|
| `GET /health` | 1 | no |
| `POST /auth/register` | 1 | no |
| `POST /auth/login` | 1 | no |
| `GET /me` | 1 | yes |
| `POST /resumes` · `GET /resumes` · `GET /resumes/:id` · `DELETE /resumes/:id` | 1 (CRUD), 2 (extraction) | yes |
| `POST /jobs` · `GET /jobs` · `GET /jobs/:id` · `DELETE /jobs/:id` | 1 (CRUD), 2 (extraction) | yes |
| `POST /matches` · `GET /matches` · `GET /matches/:id` | 3 | yes |
| `GET /resumes/:id/top-jobs` | 3 | yes |

### `GET /health`
200 `{ "status": "ok", "db": "ok" }`. Returns 503 `{ "status": "degraded", "db": "down" }` if Postgres doesn't answer `SELECT 1` within 1 s.

### `POST /auth/register`
Body: `{ "email": string (email, ≤254), "password": string (8–72 chars) }`
> 72 is bcrypt's input limit: bytes after 72 are silently ignored, so we reject longer passwords instead of pretending to use them.

- **201** `{ "user": { "id", "email", "createdAt" }, "token": "<jwt>" }`
- **400** `VALIDATION_ERROR` · **409** `EMAIL_TAKEN` (caught from Postgres `23505`)

### `POST /auth/login`
Body: `{ "email", "password" }`
- **200** `{ "user": {...}, "token": "<jwt>" }`
- **400** `VALIDATION_ERROR`
- **401** `INVALID_CREDENTIALS` with **the same message** whether the email doesn't exist or the password is wrong, so the endpoint can't be used to discover which emails are registered.

### `GET /me`
- **200** `{ "id", "email", "createdAt" }` · **401**

### `POST /resumes`
Either `multipart/form-data` with `file` (PDF or .txt, ≤ 2 MB) + `title`, or JSON `{ "title": string(1–200), "text": string(50–50 000) }`.
- **201** `{ "id", "title", "source": "pdf"|"text", "createdAt", "skills": [ { "name", "level", "years" } ] }`
- **400** · **401** · **413** · **415** · **422** (PDF has no text, e.g. a scanned image) · **502** · **503** · **504**

### `GET /resumes`
- **200** `{ "items": [ { "id", "title", "source", "createdAt", "skillCount" } ], "limit", "offset" }`

### `GET /resumes/:id`
- **200** `{ "id", "title", "source", "createdAt", "rawText", "skills": [...] }` · **400** (non-UUID) · **404**

### `DELETE /resumes/:id`
Deletes the resume, its skill links and its matches, and enqueues a graph-delete outbox row in the same transaction.
- **204** · **400** · **404**

### `POST /jobs`
Body: `{ "title": string(1–200), "company"?: string(≤200), "description": string(50–50 000) }`
- **201** `{ "id", "title", "company", "category": null, "createdAt", "skills": [ { "name", "required" } ] }`
- **400** · **401** · **502** · **503** · **504**

### `GET /jobs`, `GET /jobs/:id`, `DELETE /jobs/:id`
Same shapes and codes as the resume routes (`description` instead of `rawText`).

### `POST /matches`
Body: `{ "resumeId": uuid, "jobId": uuid }`
- **201**
  ```json
  {
    "id": "…", "resumeId": "…", "jobId": "…", "createdAt": "…",
    "score": 0.6842,
    "breakdown": [ { "skill": "kubernetes", "required": true, "weight": 2, "match": "missing", "credit": 0, "via": null } ],
    "missing": ["kubernetes"],
    "relatedYouHave": [ { "missing": "javascript", "via": "typescript", "credit": 0.6 } ],
    "explanation": "…" ,
    "graphAvailable": true
  }
  ```
  `explanation` is `null` if the LLM failed. `graphAvailable: false` means Neo4j was down and only exact matches were scored.
- **400** · **401** · **404** (resume or job missing **or not yours**)
- Not idempotent: matching the same pair twice creates two history rows, because each is a snapshot in time. (An `Idempotency-Key` header is a scale-up talking point.)

### `GET /matches`, `GET /matches/:id`
- List items: `{ "id", "resumeId", "resumeTitle", "jobId", "jobTitle", "score", "createdAt" }`
- Detail: the same body as the `POST /matches` 201.

### `GET /resumes/:id/top-jobs?limit=5`
Your jobs ranked for this resume (Neo4j shared-skill count as a fast pre-filter, then `computeMatchScore` on the top candidates).
- **200** `{ "items": [ { "jobId", "title", "score" } ] }` · **404**

### `GET /jobs/:id/similar?limit=5` *(Stage 6)*
Your other jobs most like this one. Hybrid search (BM25 + kNN, fused with RRF) when Elasticsearch is on; otherwise ranked by shared skills in Postgres. Results are always re-checked against Postgres (yours, still existing).
- **200** `{ "items": [ { "jobId", "title", "company" } ], "mode": "hybrid" | "postgres" }`
- **400** bad id or `limit` outside 1–20 · **404** not your job

### `POST /matches/:id/advice` *(Stage 6)*
Gap-advice chat (RAG) for one saved match. Body: `{ "question": string (3–500 chars) }`. Stateless: each question is answered on its own.
- **200** `{ "answer": string, "citations": [ { "id", "skill", "title" } ], "retrieval": "hybrid" | "skills" }`
- **400** validation · **404** not your match · **502/503/504** the LLM failed (same codes as extraction)

---

## Internal API (FastAPI ML service)

Called only by Express, with a timeout and an `X-Request-Id` header. It doesn't check user auth: it is not exposed publicly (only on the Compose network).

| Method & path | Stage | Body → Response |
|---|---|---|
| `GET /health` | 2 | → `{ "status": "ok", "llmProvider": "fake"\|"groq", "embedder": "fake"\|"bge-small-en-v1.5" }` |
| `POST /extract` | 2 | `{ "text": str, "kind": "resume"\|"job" }` → `{ "skills": [ { "name", "level", "years", "required" } ] }` (names already normalised) |
| `POST /extract/pdf` | 2 | multipart `file` (≤ 2 MB) → `{ "text": str, "pages": int }` |
| `POST /explain` | 2 | `{ "score", "breakdown": [...] }` → `{ "explanation": str }` |
| `POST /embed` | 6 | `{ "texts": [str] (1–64), "kind": "query"\|"passage" }` → `{ "model", "dim": 384, "vectors": [[float]] }` |
| `POST /advise` | 6 | `{ "question", "gaps": [str], "passages": [ { "id", "skill", "title", "text" } ] (≤ 10) }` → `{ "answer", "citations": [id] }` (citations ⊆ passage ids) |
| `POST /classify` | 7 | `{ "text": str }` → `{ "category": str, "confidence": float, "model": str }` |

ML error codes (passed through as the API's 502/503/504):
- **422** — request body fails Pydantic validation (FastAPI default)
- **502** `LLM_INVALID_OUTPUT` — still invalid after 2 retries
- **504** `LLM_TIMEOUT`
- **413** / **415** / **422** `PDF_NO_TEXT` — on `/extract/pdf`

> FastAPI uses 422 for body validation by default. Express maps any ML 4xx it didn't expect to 500 `INTERNAL`, because that means the API itself sent a bad request, so it's our bug and not the user's.
