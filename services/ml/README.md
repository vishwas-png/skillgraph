# services/ml — FastAPI ML/LLM service (Stage 2, Stage 7)

Stateless: text in, skills/explanations/categories out. Never touches a database.

| Folder | What goes there |
|---|---|
| `app/` | FastAPI app, routes, Pydantic schemas, `LLMClient` (Groq + Fake), `normalize_skill()`. |
| `data/` | `aliases.json`, `do_not_merge.json`, the golden set (hand-labelled by Shrey, not generated). |
| `classifier/` | Stage 7 training/eval scripts. Model artefacts are git-ignored. |
| `tests/` | pytest. |
