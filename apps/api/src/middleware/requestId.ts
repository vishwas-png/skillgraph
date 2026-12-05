// requestId.ts — gives every request an id, returns it as X-Request-Id, and logs one line per request.
// The same id is forwarded to the ML service, so one user action can be traced across both logs.
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";
import { logger } from "../logger.js";

// Reuse a client-supplied id only if it looks safe: an unchecked header value would let anyone
// write arbitrary text (newlines, fake JSON) into our logs.
const SAFE_ID = /^[A-Za-z0-9._-]{1,64}$/;

export const requestId: RequestHandler = (req, res, next) => {
  const incoming = req.get("x-request-id");
  req.id = incoming && SAFE_ID.test(incoming) ? incoming : randomUUID();
  res.setHeader("X-Request-Id", req.id);

  const start = process.hrtime.bigint();
  res.on("finish", () => {
    logger.info("request", {
      requestId: req.id,
      method: req.method,
      path: req.originalUrl.split("?")[0], // no query string: it can contain personal data
      status: res.statusCode,
      ms: Number((process.hrtime.bigint() - start) / 1_000_000n),
    });
  });
  next();
};
