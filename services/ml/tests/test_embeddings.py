"""test_embeddings.py — FakeEmbedder properties, the /embed route, and (only when the model is
installed and RUN_MODEL_TESTS=1) a real check that bge-small puts related texts closer."""

import math
import os

import pytest

from app.embeddings import DIM, FakeEmbedder, build_embedder
from tests.conftest import make_client


def dot(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=True))


def test_fake_vectors_are_deterministic_normalised_and_384_wide():
    e = FakeEmbedder()
    [a] = e.embed(["Python and Docker"], "passage")
    [b] = FakeEmbedder().embed(["Python and Docker"], "passage")  # a new instance, same output
    assert a == b
    assert len(a) == DIM
    assert math.isclose(math.sqrt(dot(a, a)), 1.0, rel_tol=1e-9)


def test_fake_texts_sharing_words_are_closer():
    e = FakeEmbedder()
    q, near, far = e.embed(
        ["kubernetes deployment", "deploy apps on kubernetes clusters", "watercolour painting"],
        "passage",
    )
    assert dot(q, near) > dot(q, far)


def test_empty_text_gives_a_zero_vector_not_nan():
    [v] = FakeEmbedder().embed(["!!!"], "query")
    assert all(x == 0.0 for x in v)


def test_unknown_embedder_is_rejected():
    with pytest.raises(ValueError):
        build_embedder("word2vec")


def test_embed_route_returns_one_vector_per_text():
    res = make_client().post("/embed", json={"texts": ["a b", "c d"], "kind": "passage"})
    assert res.status_code == 200
    body = res.json()
    assert body["model"] == "fake" and body["dim"] == DIM
    assert len(body["vectors"]) == 2 and len(body["vectors"][0]) == DIM


@pytest.mark.parametrize(
    "payload",
    [
        {"texts": [], "kind": "query"},  # nothing to embed
        {"texts": ["x"] * 65, "kind": "query"},  # batch too big
        {"texts": ["x"], "kind": "image"},  # unknown kind
    ],
)
def test_embed_route_validates_input(payload):
    assert make_client().post("/embed", json=payload).status_code == 422


@pytest.mark.skipif(
    os.environ.get("RUN_MODEL_TESTS") != "1", reason="set RUN_MODEL_TESTS=1 (downloads ~130 MB)"
)
def test_real_model_puts_related_texts_closer():
    e = build_embedder("fastembed")
    [q] = e.embed(["How do I learn container orchestration?"], "query")
    k8s, cooking = e.embed(
        ["Kubernetes schedules and scales containers across a cluster.", "Slow-cook the onions."],
        "passage",
    )
    assert dot(q, k8s) > dot(q, cooking) + 0.1
