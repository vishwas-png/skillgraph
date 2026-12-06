"""groq.py — GroqLLMClient: calls Groq's OpenAI-compatible chat API over HTTPS with httpx.
Structured output via `response_format: json_schema`, temperature 0, and a timeout on every call.
NOT yet exercised against the live API (no key during the build): see LEARNING.md → Stage 2.
"""

from typing import Any

import httpx

from app.errors import LLMTimeoutError, LLMUnavailableError
from app.llm.base import Message

GROQ_BASE_URL = "https://api.groq.com/openai/v1"


class GroqLLMClient:
    name = "groq"

    def __init__(
        self,
        api_key: str,
        model: str,
        timeout_s: float = 20.0,
        response_format: str = "json_schema",
        transport: httpx.BaseTransport | None = None,  # tests inject a mock transport
    ) -> None:
        if not api_key or not model:
            raise ValueError("GROQ_API_KEY and GROQ_MODEL must be set when LLM_PROVIDER=groq")
        self._model = model
        self._response_format = response_format
        self._http = httpx.Client(
            base_url=GROQ_BASE_URL,
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=httpx.Timeout(timeout_s),
            transport=transport,
        )

    def _post(self, body: dict[str, Any]) -> dict[str, Any]:
        try:
            res = self._http.post("/chat/completions", json=body)
        except httpx.TimeoutException as exc:
            raise LLMTimeoutError("LLM provider timed out") from exc
        except httpx.HTTPError as exc:
            raise LLMUnavailableError(f"LLM provider unreachable: {type(exc).__name__}") from exc

        if res.status_code == 400:
            err = (
                res.json().get("error", {})
                if res.headers.get("content-type", "").startswith("application/json")
                else {}
            )
            # Groq rejects generations that break JSON mode with 400 json_validate_failed and
            # includes the bad output. Hand it back so the caller's retry loop treats it as
            # "invalid output" (retry with the error) instead of a hard failure.
            if err.get("code") == "json_validate_failed":
                return {"_failed_generation": err.get("failed_generation", "")}
        if res.status_code >= 400:
            # 401 bad key, 429 rate limit, 5xx provider trouble: not fixable by re-prompting.
            raise LLMUnavailableError(f"LLM provider error {res.status_code}")
        return res.json()

    def complete_json(
        self, messages: list[Message], schema: dict[str, Any], schema_name: str
    ) -> str:
        if self._response_format == "json_schema":
            fmt: dict[str, Any] = {
                "type": "json_schema",
                "json_schema": {"name": schema_name, "schema": schema},
            }
        else:
            fmt = {"type": "json_object"}
        data = self._post(
            {
                "model": self._model,
                "messages": messages,
                "temperature": 0,  # extraction should be repeatable
                "response_format": fmt,
            }
        )
        if "_failed_generation" in data:
            return str(data["_failed_generation"])
        return str(data["choices"][0]["message"]["content"] or "")

    def complete_text(self, messages: list[Message]) -> str:
        data = self._post({"model": self._model, "messages": messages, "temperature": 0.2})
        return str(data["choices"][0]["message"]["content"] or "").strip()
