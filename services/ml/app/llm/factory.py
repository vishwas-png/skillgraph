"""factory.py — picks the LLMClient from settings. The only place that knows provider names."""

from app.config import Settings
from app.llm.base import LLMClient
from app.llm.fake import FakeLLMClient
from app.llm.groq import GroqLLMClient


def build_llm(settings: Settings) -> LLMClient:
    if settings.llm_provider == "groq":
        return GroqLLMClient(
            api_key=settings.groq_api_key,
            model=settings.groq_model,
            timeout_s=settings.llm_timeout_s,
            response_format=settings.groq_response_format,
        )
    if settings.llm_provider == "fake":
        return FakeLLMClient()
    raise ValueError(f"Unknown LLM_PROVIDER: {settings.llm_provider!r} (use 'fake' or 'groq')")
