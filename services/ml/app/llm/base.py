"""base.py — the LLMClient interface. Code depends on this, never on a provider SDK, so tests use
FakeLLMClient (free, offline, deterministic) and production swaps in Groq without other changes.
"""

from typing import Any, Protocol, TypedDict


class Message(TypedDict):
    role: str  # "system" | "user" | "assistant"
    content: str


class LLMClient(Protocol):
    name: str

    def complete_json(
        self, messages: list[Message], schema: dict[str, Any], schema_name: str
    ) -> str:
        """Return the model's raw output, which SHOULD be JSON matching `schema`.

        Returns a string on purpose: validation is the caller's job, so a provider can't
        smuggle unvalidated objects past the schema check.
        Raises LLMTimeoutError / LLMUnavailableError for transport problems.
        """
        ...

    def complete_text(self, messages: list[Message]) -> str:
        """Return free text (used for explanations)."""
        ...
