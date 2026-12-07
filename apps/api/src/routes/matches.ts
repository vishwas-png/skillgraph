// matches.ts — /matches routes (protected): create a match, list history, read one.
import { Router } from "express";
import { z } from "zod";
import type { AppDeps } from "../deps.js";
import { parse } from "../middleware/validate.js";
import { createMatch, getMatch, listMatches } from "../services/matchService.js";
import { pageQuery } from "../services/pagination.js";
import { adviceForMatch } from "../services/searchService.js";
import { idParam } from "./params.js";

const matchBody = z.object({ resumeId: z.uuid(), jobId: z.uuid() });
const adviceBody = z.object({ question: z.string().trim().min(3).max(500) });

export function matchesRouter(deps: AppDeps): Router {
  const router = Router();

  // Not idempotent on purpose: each POST is a new snapshot in the history.
  router.post("/", async (req, res) => {
    const body = parse(matchBody, req.body, "request body");
    res.status(201).json(await createMatch(deps, req.userId!, body.resumeId, body.jobId, req.id));
  });

  router.get("/", async (req, res) => {
    res.json(await listMatches(deps.db, req.userId!, parse(pageQuery, req.query, "query")));
  });

  router.get("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params, "path");
    res.json(await getMatch(deps.db, req.userId!, id));
  });

  // Stage 6: gap-advice chat (RAG). Stateless: each question is answered on its own.
  router.post("/:id/advice", async (req, res) => {
    const { id } = parse(idParam, req.params, "path");
    const { question } = parse(adviceBody, req.body, "request body");
    res.json(await adviceForMatch(deps, req.userId!, id, question, req.id));
  });

  return router;
}
