"""test_groq_client.py — GroqLLMClient's request shape and error mapping, with a mocked HTTP layer.
No network and no key: httpx.MockTransport answers instead of api.groq.com."""

import json

import httpx
import pytest

from app.errors import LLMTimeoutError, LLMUnavailableError
from app.llm.groq import GroqLLMClient

MSGS = [{"role": "user", "content": "hi"}]


def client_with(handler) -> GroqLLMClient:
    return GroqLLMClient("test-key", "some-model", transport=httpx.MockTransport(handler))


def ok(content: str) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


def test_sends_schema_temperature_0_and_auth() -> None:
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["auth"] = request.headers["authorization"]
        seen["body"] = json.loads(request.content)
        return ok('{"skills": []}')

    out = client_with(handler).complete_json(MSGS, {"type": "object"}, "skill_extraction")
    assert out == '{"skills": []}'
    assert seen["auth"] == "Bearer test-key"
    assert seen["body"]["temperature"] == 0
    assert seen["body"]["response_format"]["type"] == "json_schema"
    assert seen["body"]["response_format"]["json_schema"]["name"] == "skill_extraction"


def test_timeout_maps_to_llm_timeout() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    with pytest.raises(LLMTimeoutError):
        client_with(handler).complete_json(MSGS, {}, "x")


@pytest.mark.parametrize("status", [401, 429, 500, 503])
def test_provider_errors_map_to_unavailable(status: int) -> None:
    with pytest.raises(LLMUnavailableError):
        client_with(lambda r: httpx.Response(status, json={})).complete_json(MSGS, {}, "x")


def test_json_validate_failed_returns_the_bad_generation_for_the_retry_loop() -> None:
    body = {"error": {"code": "json_validate_failed", "failed_generation": '{"skills": [oops'}}
    out = client_with(lambda r: httpx.Response(400, json=body)).complete_json(MSGS, {}, "x")
    assert out == '{"skills": [oops'


def test_refuses_to_start_without_key_or_model() -> None:
    with pytest.raises(ValueError):
        GroqLLMClient("", "model")
