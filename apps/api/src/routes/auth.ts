// auth.ts — POST /auth/register and POST /auth/login (public). Both return { user, token }.
import { Router } from "express";
import { z } from "zod";
import type { AppDeps } from "../deps.js";
import { signToken } from "../auth/jwt.js";
import { parse } from "../middleware/validate.js";
import { login, register } from "../services/authService.js";

// Lowercase + trim BEFORE validating, so "  A@X.com " and "a@x.com" are the same account.
const email = z.string().trim().toLowerCase().pipe(z.email("Invalid email").max(254));
// bcrypt only uses the first 72 BYTES of a password; refuse longer ones instead of silently
// ignoring the end. Bytes, not characters: "é" is 2 bytes in UTF-8.
const password = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .refine((p) => Buffer.byteLength(p, "utf8") <= 72, "Password must be at most 72 bytes");

const registerBody = z.object({ email, password });
// Login doesn't re-check password rules: a rule change must not lock out existing users.
const loginBody = z.object({ email, password: z.string().min(1).max(1024) });

export function authRouter({ config, db }: AppDeps): Router {
  const router = Router();
  const tokenCfg = { secret: config.JWT_SECRET, expiresIn: config.JWT_EXPIRES_IN };

  router.post("/register", async (req, res) => {
    const body = parse(registerBody, req.body, "request body");
    const user = await register(db, body.email, body.password, config.BCRYPT_ROUNDS);
    res.status(201).json({ user, token: signToken(user.id, tokenCfg) });
  });

  router.post("/login", async (req, res) => {
    const body = parse(loginBody, req.body, "request body");
    const user = await login(db, body.email, body.password, config.BCRYPT_ROUNDS);
    res.json({ user, token: signToken(user.id, tokenCfg) });
  });

  return router;
}
