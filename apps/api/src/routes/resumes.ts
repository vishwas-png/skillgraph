// resumes.ts — /resumes routes (protected). Parse input → call the service → send the response.
import { Router } from "express";
import { z } from "zod";
import type { AppDeps } from "../deps.js";
import { parse } from "../middleware/validate.js";
import { pageQuery } from "../services/pagination.js";
import { createResume, deleteResume, getResume, listResumes } from "../services/resumeService.js";
import { idParam } from "./params.js";

const textBody = z.object({
  title: z.string().trim().min(1).max(200),
  text: z.string().trim().min(50, "Resume text must be at least 50 characters").max(50_000),
});

export function resumesRouter({ db }: AppDeps): Router {
  const router = Router();

  router.post("/", async (req, res) => {
    const body = parse(textBody, req.body, "request body");
    const resume = await createResume(db, req.userId!, {
      title: body.title,
      source: "text",
      rawText: body.text,
      skills: [], // Stage 2 fills this from the ML service
    });
    res.status(201).json(resume);
  });

  router.get("/", async (req, res) => {
    res.json(await listResumes(db, req.userId!, parse(pageQuery, req.query, "query")));
  });

  router.get("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params, "path");
    res.json(await getResume(db, req.userId!, id));
  });

  router.delete("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params, "path");
    await deleteResume(db, req.userId!, id);
    res.status(204).end();
  });

  return router;
}
