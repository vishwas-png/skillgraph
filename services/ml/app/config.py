"""config.py — settings read once from environment variables, with safe defaults for local dev.
LLM_PROVIDER=fake (the default) needs no key and costs nothing; tests always use the fake.
"""

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    llm_provider: str = "fake"  # "fake" | "groq"
    groq_api_key: str = ""
    groq_model: str = ""
    # "json_schema" = provider-enforced schema (strongest); "json_object" = valid JSON only.
    groq_response_format: str = "json_schema"
    llm_timeout_s: float = 20.0
    llm_max_retries: int = 2
    max_pdf_bytes: int = 2 * 1024 * 1024
    max_pdf_pages: int = 20
    # Cost control: longer documents are cut before they reach the LLM (tokens cost money).
    max_text_chars: int = 30_000
    # Stage 6. "fake" = hashed bag-of-words (tests, no download);
    # "fastembed" = the bge-small ONNX model.
    embedder: str = "fake"
    embed_cache_dir: str | None = None

    @classmethod
    def from_env(cls) -> "Settings":
        env = os.environ
        return cls(
            llm_provider=env.get("LLM_PROVIDER", "fake").strip().lower(),
            groq_api_key=env.get("GROQ_API_KEY", ""),
            groq_model=env.get("GROQ_MODEL", ""),
            groq_response_format=env.get("GROQ_RESPONSE_FORMAT", "json_schema"),
            llm_timeout_s=float(env.get("LLM_TIMEOUT_S", "20")),
            llm_max_retries=int(env.get("LLM_MAX_RETRIES", "2")),
            embedder=env.get("EMBEDDER", "fake").strip().lower(),
            embed_cache_dir=env.get("EMBED_CACHE_DIR") or None,
        )
