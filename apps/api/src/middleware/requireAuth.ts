// requireAuth.ts — protects a router: needs "Authorization: Bearer <jwt>", sets req.userId.
// Mounted per router (not globally), so /health and /auth stay public.
import type { RequestHandler } from "express";
import { verifyToken, type TokenConfig } from "../auth/jwt.js";
import { unauthorized } from "../errors.js";

export function requireAuth(cfg: TokenConfig): RequestHandler {
  return (req, _res, next) => {
    const header = req.get("authorization") ?? "";
    const [scheme, token] = header.split(" ");
    if (scheme?.toLowerCase() !== "bearer" || !token) {
      throw unauthorized("Missing bearer token");
    }
    // verifyToken throws a 401 AppError ("Token expired" / "Invalid token"); Express 5 forwards
    // anything thrown here to the error handler.
    req.userId = verifyToken(token, cfg);
    next();
  };
}
