"""conftest.py — shared pytest fixtures: an app wired to a FakeLLMClient, and a tiny PDF builder."""

import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.llm.fake import FakeLLMClient
from app.main import create_app


def make_client(llm=None, **settings) -> TestClient:
    return TestClient(create_app(Settings(**settings), llm=llm or FakeLLMClient()))


@pytest.fixture
def client() -> TestClient:
    return make_client()


def make_pdf(lines: list[str]) -> bytes:
    """Builds a valid one-page PDF with the given text lines (no PDF library needed).
    Byte offsets in the xref table are computed, so pypdf reads it without repairs."""
    ops = ["BT", "/F1 12 Tf", "72 720 Td", "14 TL"]
    for line in lines:
        safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        ops.append(f"({safe}) Tj T*")
    ops.append("ET")
    stream = "\n".join(ops).encode("latin-1")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, obj in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n".encode() + obj + b"\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offsets)
    out += f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return bytes(out)
