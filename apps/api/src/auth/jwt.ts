// jwt.ts — signs and verifies access tokens. HS256 with the algorithm PINNED on verify:
// without `algorithms: ["HS256"]` a library may accept whatever "alg" the token's own header claims.
import jwt from "jsonwebtoken";
import type { SignOptions } from "jsonwebtoken";
import { unauthorized } from "../errors.js";

export interface TokenConfig {
  secret: string;
  expiresIn: string; // e.g. "1h", "15m"
}

export function signToken(userId: string, cfg: TokenConfig): string {
  // `sub` (subject) is the standard claim for "who this token is about".
  return jwt.sign({}, cfg.secret, {
    algorithm: "HS256",
    subject: userId,
    expiresIn: cfg.expiresIn as SignOptions["expiresIn"],
  });
}

/** Returns the user id, or throws a 401 AppError that says WHY (expired vs invalid). */
export function verifyToken(token: string, cfg: TokenConfig): string {
  try {
    const payload = jwt.verify(token, cfg.secret, { algorithms: ["HS256"] });
    if (typeof payload === "string" || typeof payload.sub !== "string") {
      throw unauthorized("Invalid token");
    }
    return payload.sub;
  } catch (err) {
    // Telling the client "expired" is safe and useful: the frontend can send the user to login.
    if (err instanceof jwt.TokenExpiredError) throw unauthorized("Token expired");
    throw unauthorized("Invalid token");
  }
}
