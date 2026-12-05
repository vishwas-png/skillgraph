// me.ts — GET /me: who does this token belong to? Used by the frontend to check a stored token.
import { Router } from "express";
import type { AppDeps } from "../deps.js";
import { unauthorized } from "../errors.js";
import { getUser } from "../services/authService.js";

export function meRouter({ db }: AppDeps): Router {
  const router = Router();
  router.get("/", async (req, res) => {
    const user = await getUser(db, req.userId!);
    // A valid token for a deleted user: treat it like a bad token.
    if (!user) throw unauthorized("Invalid token");
    res.json(user);
  });
  return router;
}
