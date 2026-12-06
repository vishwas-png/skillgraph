"""schemas.py — Pydantic models for requests, responses and the LLM's output.
The LLM output model is the contract: anything that doesn't fit it is rejected and retried.
"""

from typing import Literal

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
