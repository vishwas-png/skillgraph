"""embeddings.py — text → vector, behind one Embedder interface (same idea as LLMClient).
FastEmbedder runs a small ONNX model on the CPU (no API key, no PyTorch); FakeEmbedder is a
deterministic bag-of-words hash for tests and for local dev without the model download.
"""

import hashlib
import math
import re
from typing import Literal, Protocol

Kind = Literal["query", "passage"]
DIM = 384  # bge-small-en-v1.5's output size; the fake uses the same so indices are compatible

_WORD = re.compile(r"[a-z0-9+#.]+")


class Embedder(Protocol):
    name: str
    dim: int

    def embed(self, texts: list[str], kind: Kind) -> list[list[float]]:
        """One L2-normalised vector per text (so cosine similarity = dot product)."""
        ...


def _normalise(v: list[float]) -> list[float]:
    norm = math.sqrt(sum(x * x for x in v))
    return [x / norm for x in v] if norm > 0 else v


class FakeEmbedder:
    """Feature hashing: each word adds +1 to one of DIM buckets (chosen by a stable hash).
    Texts sharing words get similar vectors, so search tests behave sensibly — but it knows
    nothing about meaning ("k8s" and "kubernetes" are unrelated to it)."""

    name = "fake"
    dim = DIM

    def embed(self, texts: list[str], kind: Kind) -> list[list[float]]:
        out = []
        for text in texts:
            v = [0.0] * DIM
            for word in _WORD.findall(text.lower()):
                # md5 for a hash that is stable across runs (Python's hash() is salted per process).
                h = int.from_bytes(hashlib.md5(word.encode()).digest()[:4], "little")
                v[h % DIM] += 1.0
            out.append(_normalise(v))
        return out


class FastEmbedder:
    """BAAI/bge-small-en-v1.5 via fastembed (ONNX Runtime, CPU). The model (~130 MB) downloads
    on first use; the Docker image downloads it at build time so containers start offline."""

    name = "bge-small-en-v1.5"
    dim = DIM

    def __init__(self, cache_dir: str | None = None) -> None:
        # Imported here so tests and fake mode never load onnxruntime.
        from fastembed import TextEmbedding

        self._model = TextEmbedding("BAAI/bge-small-en-v1.5", cache_dir=cache_dir)

    def embed(self, texts: list[str], kind: Kind) -> list[list[float]]:
        # bge models are trained with a special prefix for queries; fastembed adds it for us.
        if kind == "query":
            vectors = self._model.query_embed(texts)
        else:
            vectors = self._model.passage_embed(texts)
        return [_normalise([float(x) for x in v]) for v in vectors]


def build_embedder(provider: str, cache_dir: str | None = None) -> Embedder:
    if provider == "fake":
        return FakeEmbedder()
    if provider == "fastembed":
        return FastEmbedder(cache_dir)
    raise ValueError(f"Unknown EMBEDDER {provider!r} (expected 'fake' or 'fastembed')")
