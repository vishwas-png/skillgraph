"""test_api.py — HTTP behaviour of every route, including error codes and the request id."""

from app.errors import LLMTimeoutError
from app.llm.fake import FakeLLMClient
from tests.conftest import make_client, make_pdf


class TimeoutLLM(FakeLLMClient):
    def complete_json(self, *args, **kwargs):
        raise LLMTimeoutError("LLM provider timed out")


def test_health_reports_provider(client) -> None:
    assert client.get("/health").json() == {
        "status": "ok",
        "llmProvider": "fake",
        "embedder": "fake",
    }


def test_extract_returns_normalised_skills(client) -> None:
    res = client.post("/extract", json={"kind": "resume", "text": "I use Python, JS and Postgres"})
    assert res.status_code == 200
    assert [s["name"] for s in res.json()["skills"]] == ["javascript", "postgresql", "python"]


def test_request_id_is_echoed_or_generated(client) -> None:
    echoed = client.post(
        "/extract", json={"kind": "job", "text": "Python"}, headers={"X-Request-Id": "abc-1"}
    )
    assert echoed.headers["x-request-id"] == "abc-1"
    generated = client.get("/health", headers={"X-Request-Id": "bad id with spaces"})
    assert generated.headers["x-request-id"] != "bad id with spaces"


def test_bad_llm_output_after_retries_is_502_with_our_error_shape() -> None:
    client = make_client(FakeLLMClient(scripted=["junk", "junk", "junk"]))
    res = client.post("/extract", json={"kind": "resume", "text": "Python"})
    assert res.status_code == 502
    assert res.json()["error"]["code"] == "LLM_INVALID_OUTPUT"


def test_llm_timeout_is_504() -> None:
    res = make_client(TimeoutLLM()).post("/extract", json={"kind": "resume", "text": "Python"})
    assert res.status_code == 504
    assert res.json()["error"]["code"] == "LLM_TIMEOUT"


def test_request_validation_is_422(client) -> None:
    assert client.post("/extract", json={"kind": "cv", "text": "x"}).status_code == 422
    assert client.post("/extract", json={"kind": "resume", "text": ""}).status_code == 422


def test_pdf_to_text(client) -> None:
    pdf = make_pdf(["Jane Doe - Backend Engineer", "Skills: Python, FastAPI, PostgreSQL"])
    res = client.post("/extract/pdf", files={"file": ("cv.pdf", pdf, "application/pdf")})
    assert res.status_code == 200
    assert "Skills: Python, FastAPI, PostgreSQL" in res.json()["text"]
    assert res.json()["pages"] == 1


def test_pdf_rejects_non_pdf_bytes_even_with_a_pdf_name(client) -> None:
    res = client.post("/extract/pdf", files={"file": ("cv.pdf", b"hello", "application/pdf")})
    assert res.status_code == 415


def test_pdf_too_large_is_413() -> None:
    client = make_client(max_pdf_bytes=1_000)
    pdf = make_pdf(["x" * 80] * 30)
    res = client.post("/extract/pdf", files={"file": ("cv.pdf", pdf, "application/pdf")})
    assert res.status_code == 413


def test_pdf_without_text_is_422(client) -> None:
    res = client.post("/extract/pdf", files={"file": ("scan.pdf", make_pdf([]), "application/pdf")})
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "PDF_NO_TEXT"


def test_explain_uses_the_given_score(client) -> None:
    body = {
        "score": 0.68,
        "breakdown": [
            {"skill": "kubernetes", "required": True, "weight": 2, "match": "missing", "credit": 0},
            {
                "skill": "javascript",
                "required": True,
                "weight": 2,
                "match": "related",
                "credit": 0.6,
                "via": "typescript",
            },
        ],
    }
    res = client.post("/explain", json=body)
    assert res.status_code == 200
    assert "68%" in res.json()["explanation"]
    assert "kubernetes" in res.json()["explanation"]


def test_explain_rejects_scores_outside_0_1(client) -> None:
    assert client.post("/explain", json={"score": 1.5, "breakdown": []}).status_code == 422


def test_empty_explanation_is_502() -> None:
    client = make_client(FakeLLMClient(scripted=["   "]))
    res = client.post("/explain", json={"score": 0.5, "breakdown": []})
    assert res.status_code == 502
