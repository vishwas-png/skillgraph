// jobs.ts — /jobs routes (protected). Same structure as resumes.ts: extract skills, then save.
import { Router } from "express";
import { z } from "zod";
import type { AppDeps } from "../deps.js";
import { parse } from "../middleware/validate.js";
import { dedupeJobSkills } from "../services/dedupe.js";
import { pageQuery } from "../services/pagination.js";
import { createJob, deleteJob, getJob, listJobs } from "../services/jobService.js";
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

export function jobsRouter({ db, ml }: AppDeps): Router {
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

  router.delete("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params, "path");
    await deleteJob(db, req.userId!, id);
    res.status(204).end();
  });

  return router;
}
