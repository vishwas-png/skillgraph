"""errors.py — errors the service raises on purpose. main.py maps each to an HTTP status and the
same {"error": {code, message, details}} body the Express API uses.
"""


class ServiceError(Exception):
    status = 500
    code = "INTERNAL"

    def __init__(self, message: str, details: object | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.details = details


class LLMTimeoutError(ServiceError):
    status, code = 504, "LLM_TIMEOUT"


class LLMUnavailableError(ServiceError):
    """Provider down, auth failed, rate limited: not the model's fault, not retried here."""

    status, code = 502, "LLM_UNAVAILABLE"


class LLMInvalidOutputError(ServiceError):
    """Still not valid against the schema after all retries."""

    status, code = 502, "LLM_INVALID_OUTPUT"


class FileTooLargeError(ServiceError):
    status, code = 413, "FILE_TOO_LARGE"


class UnsupportedMediaError(ServiceError):
    status, code = 415, "UNSUPPORTED_MEDIA_TYPE"


class PdfNoTextError(ServiceError):
    status, code = 422, "PDF_NO_TEXT"
