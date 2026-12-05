# 005 — One `LLMClient` interface: Groq in production, `FakeLLMClient` everywhere else

- **Status:** accepted · **Date:** 2026-12-03 · **Stage:** 0 (decision), 2 (code)

## Context
Tests and local development must work offline, for free and deterministically. Real extraction needs a capable, cheap, fast model.

## Decision
All LLM calls go through an `LLMClient` interface in `services/ml`. Two implementations:
- `FakeLLMClient` — deterministic canned output (keyword-based), used by tests, CI and local dev **until Stage 2 is finished**. Selected by `LLM_PROVIDER=fake` (the default).
- `GroqLLMClient` — selected by `LLM_PROVIDER=groq` + `GROQ_API_KEY`. The exact model is chosen in Stage 2 from Groq's current list (it must support JSON/structured output).

## Alternatives
- **Call the provider SDK directly in route code** — untestable without network, hard to swap.
- **Mock HTTP in every test** — brittle, and it tests the mock.
- **Other providers (OpenAI, Anthropic, Gemini)** — all workable behind the same interface. Groq was the owner's pick (fast inference, free tier).

## Consequences
+ The test suite never needs a key or costs money.
+ Swapping provider = one new class.
− The fake can hide real-model failure modes, so the golden-set evaluation (Stage 2) must run against Groq, and its numbers are reported only from real runs.
