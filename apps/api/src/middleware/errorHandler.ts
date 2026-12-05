// errorHandler.ts — the LAST middleware. Every error becomes { error: { code, message, details } }.
// Expected errors (AppError) keep their status; anything else is a bug: logged with its stack
// server-side, and the client only gets a generic 500 (a stack trace would leak internals).
import type { ErrorRequestHandler, RequestHandler } from "express";
import multer from "multer";
import { AppError } from "../errors.js";
import { logger } from "../logger.js";

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: `Route ${req.method} ${req.path} not found`,
      details: null,
    },
  });
};

/** Maps known library errors to our AppError; returns null for unknown errors. */
function toAppError(err: unknown): AppError | null {
  if (err instanceof AppError) return err;
  // Errors thrown by express.json() carry a `type` field.
  const type = (err as { type?: unknown })?.type;
  if (type === "entity.parse.failed")
    return new AppError(400, "VALIDATION_ERROR", "Malformed JSON body");
  if (type === "entity.too.large")
    return new AppError(413, "PAYLOAD_TOO_LARGE", "Request body too large");
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE")
      return new AppError(413, "PAYLOAD_TOO_LARGE", "File too large");
    return new AppError(400, "VALIDATION_ERROR", err.message);
  }
  return null;
}

// Express recognises an error handler by its FOUR parameters, so `_next` must stay.
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  const appErr = toAppError(err);
  if (appErr) {
    if (appErr.status >= 500) {
      logger.error("upstream failure", {
        requestId: req.id,
        code: appErr.code,
        msg: appErr.message,
      });
    }
    res.status(appErr.status).json({
      error: { code: appErr.code, message: appErr.message, details: appErr.details },
    });
    return;
  }
  logger.error("unhandled error", {
    requestId: req.id,
    err: err instanceof Error ? { message: err.message, stack: err.stack } : String(err),
  });
  res.status(500).json({
    error: { code: "INTERNAL", message: "Internal server error", details: { requestId: req.id } },
  });
};
