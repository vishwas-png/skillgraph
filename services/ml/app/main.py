"""main.py — the FastAPI app: /health, /extract, /extract/pdf, /explain, /embed, /advise.
create_app() takes its dependencies (LLM client, normaliser) as arguments, so tests pass a
scripted FakeLLMClient. Run locally: uvicorn app.main:app --reload --port 8000
"""

import logging
import re
import time
import uuid
from typing import Annotated

from fastapi import FastAPI, File, Request, UploadFile
from fastapi.responses import JSONResponse

from app.advice import advise
from app.config import Settings
from app.embeddings import Embedder, build_embedder
from app.errors import FileTooLargeError, LLMInvalidOutputError, ServiceError
from app.extraction import explain_prompt, extract_skills
from app.llm.base import LLMClient
from app.llm.factory import build_llm
from app.logging_setup import configure_logging, request_id_var
from app.normalize import Normalizer, default_normalizer
from app.pdf import pdf_to_text
from app.schemas import (
    AdviceOutput,
    AdviceRequest,
    EmbedRequest,
    EmbedResponse,
    ExplainRequest,
    ExplainResponse,
    ExtractRequest,
    ExtractResponse,
    PdfTextResponse,
)

log = logging.getLogger("ml.http")
_SAFE_ID = re.compile(r"^[A-Za-z0-9._-]{1,64}$")


def create_app(
    settings: Settings | None = None,
    llm: LLMClient | None = None,
    normalizer: Normalizer | None = None,
    embedder: Embedder | None = None,
) -> FastAPI:
    settings = settings or Settings.from_env()
    llm = llm or build_llm(settings)
    normalizer = normalizer or default_normalizer()
    embedder = embedder or build_embedder(settings.embedder, settings.embed_cache_dir)
    configure_logging()

    app = FastAPI(title="SkillGraph ML service", version="1.0.0")

    @app.middleware("http")
    async def request_id_and_access_log(request: Request, call_next):
        # Same rule as the Express API: reuse a safe incoming id, else make one.
        incoming = request.headers.get("x-request-id", "")
        rid = incoming if _SAFE_ID.match(incoming) else str(uuid.uuid4())
        token = request_id_var.set(rid)
        start = time.perf_counter()
        try:
            response = await call_next(request)
        finally:
            request_id_var.reset(token)
        response.headers["X-Request-Id"] = rid
        log.info(
            "request",
            extra={
                "fields": {
                    "requestId": rid,
                    "method": request.method,
                    "path": request.url.path,
                    "status": response.status_code,
                    "ms": round((time.perf_counter() - start) * 1000),
                }
            },
        )
        return response

    @app.exception_handler(ServiceError)
    async def service_error(_request: Request, exc: ServiceError) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status,
            content={"error": {"code": exc.code, "message": exc.message, "details": exc.details}},
        )

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok", "llmProvider": llm.name, "embedder": embedder.name}

    # Plain `def` (not async): the LLM call blocks, so FastAPI runs these in a thread pool
    # instead of freezing the event loop for every other request.
    @app.post("/extract", response_model=ExtractResponse)
    def extract(body: ExtractRequest) -> ExtractResponse:
        skills = extract_skills(
            llm,
            body.text,
            body.kind,
            normalizer,
            max_retries=settings.llm_max_retries,
            max_chars=settings.max_text_chars,
        )
        return ExtractResponse(skills=skills)

    @app.post("/extract/pdf", response_model=PdfTextResponse)
    def extract_pdf(file: Annotated[UploadFile, File()]) -> PdfTextResponse:
        # Read at most limit+1 bytes: enough to know it's too big without loading a huge file.
        data = file.file.read(settings.max_pdf_bytes + 1)
        if len(data) > settings.max_pdf_bytes:
            raise FileTooLargeError("PDF is larger than 2 MB")
        text, pages = pdf_to_text(data, settings.max_pdf_bytes, settings.max_pdf_pages)
        return PdfTextResponse(text=text, pages=pages)

    @app.post("/explain", response_model=ExplainResponse)
    def explain(body: ExplainRequest) -> ExplainResponse:
        text = llm.complete_text(
            explain_prompt(body.score, [b.model_dump() for b in body.breakdown])
        ).strip()
        if not text:
            raise LLMInvalidOutputError("LLM returned an empty explanation")
        return ExplainResponse(explanation=text[:1000])

    @app.post("/embed", response_model=EmbedResponse)
    def embed(body: EmbedRequest) -> EmbedResponse:
        vectors = embedder.embed(body.texts, body.kind)
        return EmbedResponse(model=embedder.name, dim=embedder.dim, vectors=vectors)

    @app.post("/advise", response_model=AdviceOutput)
    def advise_route(body: AdviceRequest) -> AdviceOutput:
        return advise(llm, body.question, body.gaps, body.passages, settings.llm_max_retries)

    return app


# Module-level app for `uvicorn app.main:app`. Built lazily from env vars at import time.
app = create_app()
