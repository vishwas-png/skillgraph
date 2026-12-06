# services/ml — FastAPI ML/LLM service (Stage 2, Stage 7)

Stateless: text in, skills/explanations out. Never touches a database. Called only by the Express API.

| Path | What it is |
|---|---|
| `app/main.py` | `create_app()`: `/health`, `/extract`, `/extract/pdf`, `/explain` |
| `app/llm/` | `LLMClient` interface, `FakeLLMClient` (default, no key), `GroqLLMClient`, factory |
| `app/extraction.py` | Prompt (injection guard), retry-on-invalid-output loop, normalise + dedupe, explain prompt |
| `app/normalize.py` + `data/*.json` | Skill-name normalisation: aliases + do-not-merge list |
| `app/pdf.py` | PDF → text with size/page limits |
| `app/evaluation.py`, `scripts/eval_golden.py`, `golden/` | Precision/recall against **hand-labelled** documents |
| `tests/` | pytest (83 tests, no network) |

Run: `uvicorn app.main:app --reload --port 8000` from this folder (inside `.venv`).
