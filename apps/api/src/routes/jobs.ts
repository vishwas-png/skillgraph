// jobs.ts — /jobs routes (protected). Same structure as resumes.ts: extract skills, then save.
import { Router } from "express";
import { z } from "zod";
import type { AppDeps } from "../deps.js";
import { parse } from "../middleware/validate.js";
import { dedupeJobSkills } from "../services/dedupe.js";
import { pageQuery } from "../services/pagination.js";
import { createJob, deleteJob, getJob, listJobs } from "../services/jobService.js";
import { similarJobs } from "../services/searchService.js";
import { idParam } from "./params.js";

const jobBody = z.object({
  title: z.string().trim().min(1).max(200),
  company: z.string().trim().max(200).optional(),
  description: z
    .string()
    .trim()
    .min(50, "Job description must be at least 50 characters")
    .max(50_000),
});

const similarQuery = z.object({ limit: z.coerce.number().int().min(1).max(20).default(5) });

export function jobsRouter({ db, ml, search }: AppDeps): Router {
  const router = Router();

  router.post("/", async (req, res) => {
    const body = parse(jobBody, req.body, "request body");
    // Extraction BEFORE the transaction (see resumes.ts).
    const skills = dedupeJobSkills(await ml.extract(body.description, "job", req.id));
    const job = await createJob(db, req.userId!, {
      title: body.title,
      company: body.company || null,
      description: body.description,
      skills,
    });
    res.status(201).json(job);
  });

  router.get("/", async (req, res) => {
    res.json(await listJobs(db, req.userId!, parse(pageQuery, req.query, "query")));
  });

  router.get("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params, "path");
    res.json(await getJob(db, req.userId!, id));
  });

  // Stage 6: your other jobs most like this one (hybrid search, Postgres fallback).
  router.get("/:id/similar", async (req, res) => {
    const { id } = parse(idParam, req.params, "path");
    const { limit } = parse(similarQuery, req.query, "query");
    res.json(await similarJobs({ db, ml, search }, req.userId!, id, limit, req.id));
  });

  router.delete("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params, "path");
    await deleteJob(db, req.userId!, id);
    res.status(204).end();
  });

  return router;
}
