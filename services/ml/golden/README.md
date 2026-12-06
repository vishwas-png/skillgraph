# Golden set — hand-labelled by Shrey (not generated)

Measures how well extraction works, with numbers instead of "it looks right".

## How to fill it in
1. Put 5 resumes and 5 job descriptions here as plain text, named as in `labels.json`
   (`resume-1.txt` … `resume-5.txt`, `job-1.txt` … `job-5.txt`). Remove names, phones and emails first.
2. For each file, list the skills **you** see in it in `labels.json` → `skills`, by reading the text yourself.
   Write any spelling ("JS", "Postgres"): the script normalises labels the same way as extraction.
   For jobs, put required skills in `skills` and nice-to-haves in `nice_to_have`.
3. Run (from `services/ml`):
   ```bash
   .venv/Scripts/python scripts/eval_golden.py            # uses LLM_PROVIDER from your env (fake by default)
   LLM_PROVIDER=groq .venv/Scripts/python scripts/eval_golden.py
   ```
4. Copy the printed precision/recall into LEARNING.md → Stage 2, with the date and the model name.

Rules: label before you look at the model's output, and don't change labels to match it. Numbers from
`LLM_PROVIDER=fake` measure the keyword fake, not a real model, so don't quote them as results.
