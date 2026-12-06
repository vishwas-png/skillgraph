"""pdf.py — PDF bytes → plain text with pypdf. Limits on size and pages, so a huge or malicious PDF
can't tie up the service. Scanned PDFs (images only) have no text layer → PdfNoTextError (422).
"""

import io

from pypdf import PdfReader
from pypdf.errors import PdfReadError

from app.errors import FileTooLargeError, PdfNoTextError, UnsupportedMediaError


def pdf_to_text(data: bytes, max_bytes: int, max_pages: int) -> tuple[str, int]:
    """Returns (text, pages_read)."""
    if len(data) > max_bytes:
        raise FileTooLargeError(f"PDF is larger than {max_bytes // (1024 * 1024)} MB")
    # Magic bytes, not the filename or Content-Type: both are chosen by the client.
    if not data.startswith(b"%PDF-"):
        raise UnsupportedMediaError("File is not a PDF")
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise PdfNoTextError("PDF is password-protected")
        pages = reader.pages[:max_pages]
        text = "\n".join((page.extract_text() or "") for page in pages)
    except PdfReadError as exc:
        raise UnsupportedMediaError("PDF could not be read") from exc
    text = "\n".join(line.rstrip() for line in text.splitlines()).strip()
    if len(text) < 20:
        raise PdfNoTextError("PDF has no extractable text (is it a scanned image?)")
    return text, len(pages)
