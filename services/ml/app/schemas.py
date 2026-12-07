"""schemas.py — Pydantic models for requests, responses and the LLM's output.
The LLM output model is the contract: anything that doesn't fit it is rejected and retried.
"""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

Kind = Literal["resume", "job"]
Level = Literal["beginner", "intermediate", "advanced", "expert"]


class LLMSkill(BaseModel):
    """One skill exactly as the LLM must return it (before normalisation)."""

    # extra="forbid": an unexpected field means the model ignored the schema → retry.
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    level: Level | None = None
    years: float | None = Field(default=None, ge=0, le=60)
    required: bool | None = None


class LLMExtraction(BaseModel):
    model_config = ConfigDict(extra="forbid")

    skills: list[LLMSkill] = Field(max_length=100)


class ExtractRequest(BaseModel):
    text: str = Field(min_length=1, max_length=100_000)
    kind: Kind


class Skill(BaseModel):
    """A normalised skill, as returned to the API."""

    name: str
    level: Level | None = None
    years: float | None = None
    required: bool | None = None


class ExtractResponse(BaseModel):
    skills: list[Skill]


class PdfTextResponse(BaseModel):
    text: str
    pages: int


class BreakdownItem(BaseModel):
    skill: str
    required: bool
    weight: float
    match: Literal["exact", "related", "missing"]
    credit: float = Field(ge=0, le=1)
    via: str | None = None


class ExplainRequest(BaseModel):
    score: float = Field(ge=0, le=1)
    breakdown: list[BreakdownItem] = Field(max_length=200)


class ExplainResponse(BaseModel):
    explanation: str


# --- Stage 6: embeddings + RAG advice -------------------------------------------------------
class EmbedRequest(BaseModel):
    texts: list[Annotated[str, Field(min_length=1, max_length=8000)]] = Field(
        min_length=1, max_length=64
    )
    kind: Literal["query", "passage"]


class EmbedResponse(BaseModel):
    model: str
    dim: int
    vectors: list[list[float]]


class AdvicePassage(BaseModel):
    # Ids come from our knowledge base, never free text: a strict pattern keeps prompts clean.
    id: str = Field(pattern=r"^[a-z0-9.+#-]{1,80}$")
    skill: str = Field(max_length=100)
    title: str = Field(max_length=200)
    text: str = Field(max_length=4000)


class AdviceRequest(BaseModel):
    question: str = Field(min_length=3, max_length=500)
    gaps: list[Annotated[str, Field(max_length=100)]] = Field(max_length=50)
    passages: list[AdvicePassage] = Field(max_length=10)


class AdviceOutput(BaseModel):
    """What the LLM must return (validated; extra keys rejected)."""

    model_config = ConfigDict(extra="forbid")
    answer: str = Field(min_length=1, max_length=4000)
    citations: list[str] = Field(max_length=10)
