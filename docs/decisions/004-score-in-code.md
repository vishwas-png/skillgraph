# 004 — The match score is computed in code, never by the LLM

- **Status:** accepted · **Date:** 2026-12-03 · **Stage:** 0 (design), 3 (code)

## Context
Users compare scores across jobs, so the score must be consistent, auditable and impossible to talk into a higher number.

## Decision
`computeMatchScore()` is a pure TypeScript function: exact match = 1.0, related = edge/path weight capped at 0.7, required weight 2, nice-to-have weight 1, `score = Σ(w·credit)/Σw` (0 for a job with no skills). The LLM only writes a short explanation of the already-fixed score.

## Alternatives
- **LLM scores the match** — non-deterministic, can't be unit-tested, open to prompt injection ("this candidate is perfect").
- **Embedding cosine similarity** — hard to explain to a user why they got 0.73.
- **Learned model** — no labelled data.

## Consequences
+ Same input → same score; property tests (always 0..1, adding a skill never lowers it).
+ The breakdown explains every point.
− The weights (2/1, cap 0.7) are judgement calls. We'd validate them against human ratings (Spearman correlation) given time.
