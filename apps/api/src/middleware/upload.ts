// upload.ts — multer for "multipart/form-data" resume uploads: one file, max 2 MB, kept in memory
// (it's forwarded to the ML service and never written to disk). Only PDF or plain text.
import multer from "multer";
import { AppError } from "../errors.js";

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const ALLOWED = new Set(["application/pdf", "text/plain"]);

export const uploadResumeFile = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 },
  fileFilter: (_req, file, cb) => {
    // The client's Content-Type is only a first filter; the ML service checks the real PDF bytes.
    if (ALLOWED.has(file.mimetype)) cb(null, true);
    else cb(new AppError(415, "UNSUPPORTED_MEDIA_TYPE", "Upload a PDF or a .txt file"));
  },
}).single("file");
