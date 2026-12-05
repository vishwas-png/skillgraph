// health.ts — GET /health for Docker/K8s healthchecks: 200 if Postgres answers within 1 s, else 503.
import { Router } from "express";
import type { AppDeps } from "../deps.js";

export function healthRouter({ db }: AppDeps): Router {
  const router = Router();
  router.get("/health", async (_req, res) => {
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), 1_000).unref(),
    );
    try {
      await Promise.race([db.query("SELECT 1"), timeout]);
      res.json({ status: "ok", db: "ok" });
    } catch {
      res.status(503).json({ status: "degraded", db: "down" });
    }
  });
  return router;
}
