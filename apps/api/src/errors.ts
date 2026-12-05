// errors.ts — the one error type the app throws on purpose. The error handler turns it into
// { error: { code, message, details } }. Anything that is NOT an AppError is a bug and becomes a 500.

export type ErrorDetails = unknown[] | Record<string, unknown> | null;

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: ErrorDetails = null,
  ) {
    super(message);
    this.name = "AppError";
  }
}

// Small factories so routes read like the API docs (docs/api.md → status-code table).
export const badRequest = (message: string, details: ErrorDetails = null) =>
  new AppError(400, "VALIDATION_ERROR", message, details);
export const unauthorized = (message: string, code = "UNAUTHORIZED") =>
  new AppError(401, code, message);
export const notFound = (what = "Resource") => new AppError(404, "NOT_FOUND", `${what} not found`);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
