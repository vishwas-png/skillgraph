// resumes.ts — /resumes routes (protected). Create accepts JSON text OR a PDF/.txt upload.
// Order in POST: parse → (PDF → text) → LLM extraction → dedupe → ONE DB transaction.
// The slow ML calls finish BEFORE the transaction opens, so no DB connection waits on the LLM.
import { Router } from "express";
import { z } from "zod";
import type { AppDeps } from "../deps.js";
import { badRequest } from "../errors.js";
import { uploadResumeFile } from "../middleware/upload.js";
import { parse } from "../middleware/validate.js";
import { dedupeResumeSkills } from "../services/dedupe.js";
import { pageQuery } from "../services/pagination.js";
import { topJobsForResume } from "../services/matchService.js";
import { createResume, deleteResume, getResume, listResumes } from "../services/resumeService.js";
import { idParam } from "./params.js";

const title = z.string().trim().min(1).max(200);
const resumeText = z
  .string()
  .trim()
  .min(50, "Resume text must be at least 50 characters")
  .max(50_000);
const textBody = z.object({ title, text: resumeText });
const fileFields = z.object({ title });

const topJobsQuery = z.object({ limit: z.coerce.number().int().min(1).max(20).default(5) });

export function resumesRouter({ db, ml, graph }: AppDeps): Router {
  const router = Router();

  router.post("/", uploadResumeFile, async (req, res) => {
    let source: "pdf" | "text";
    let text: string;
    let resumeTitle: string;

    if (req.file) {
      resumeTitle = parse(fileFields, req.body, "form fields").title;
      if (req.file.mimetype === "application/pdf") {
        source = "pdf";
        text = await ml.pdfToText(req.file.buffer, req.file.originalname, req.id);
      } else {
        source = "text";
        text = req.file.buffer.toString("utf8");
      }
      const checked = resumeText.safeParse(text);
      if (!checked.success) throw badRequest("File text is too short or too long");
      text = checked.data;
    } else {
      const body = parse(textBody, req.body, "request body");
      source = "text";
      text = body.text;
      resumeTitle = body.title;
    }

    // LLM call: may take seconds, may fail (502/503/504). Nothing has been written yet.
    const skills = dedupeResumeSkills(await ml.extract(text, "resume", req.id));
    const resume = await createResume(db, req.userId!, {
      title: resumeTitle,
      source,
      rawText: text,
      skills,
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

  // Your jobs ranked for this resume (Neo4j pre-filter, then the real score in code).
  router.get("/:id/top-jobs", async (req, res) => {
    const { id } = parse(idParam, req.params, "path");
    const { limit } = parse(topJobsQuery, req.query, "query");
    res.json(await topJobsForResume({ db, graph }, req.userId!, id, limit, req.id));
  });

  router.delete("/:id", async (req, res) => {
    const { id } = parse(idParam, req.params, "path");
    await deleteResume(db, req.userId!, id);
    res.status(204).end();
  });

  return router;
}
