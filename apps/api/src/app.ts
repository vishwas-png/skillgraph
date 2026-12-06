// app.ts — builds the Express app from its dependencies but does NOT listen.
// Tests import createApp() and drive it with supertest; index.ts adds the network + shutdown.
import cors from "cors";
import express, { type Express } from "express";
import type { AppDeps } from "./deps.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { requestId } from "./middleware/requestId.js";
import { requireAuth } from "./middleware/requireAuth.js";
import { authRouter } from "./routes/auth.js";
import { healthRouter } from "./routes/health.js";
import { jobsRouter } from "./routes/jobs.js";
import { matchesRouter } from "./routes/matches.js";
import { meRouter } from "./routes/me.js";
import { resumesRouter } from "./routes/resumes.js";

export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable("x-powered-by"); // don't advertise the framework to scanners

  // ORDER MATTERS (see LEARNING.md → Stage 1 → app.ts):
  // 1. request id first, so every later log line and error response can include it
  app.use(requestId);
  // 2. CORS before routes, so preflight OPTIONS requests are answered before auth runs
  app.use(
    cors({
      origin: deps.config.CORS_ORIGIN.split(",").map((o) => o.trim()),
      exposedHeaders: ["X-Request-Id"],
    }),
  );
  // 3. JSON body with a size cap: a 1 GB body can't exhaust memory
  app.use(express.json({ limit: "1mb" }));

  // 4. routes: public first, then protected routers behind requireAuth
  const auth = requireAuth({
    secret: deps.config.JWT_SECRET,
    expiresIn: deps.config.JWT_EXPIRES_IN,
  });
  app.use(healthRouter(deps));
  app.use("/auth", authRouter(deps));
  app.use("/me", auth, meRouter(deps));
  app.use("/resumes", auth, resumesRouter(deps));
  app.use("/jobs", auth, jobsRouter(deps));
  app.use("/matches", auth, matchesRouter(deps));

  // 5. nothing matched → 404 in our error shape; 6. error handler LAST (catches everything above)
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
