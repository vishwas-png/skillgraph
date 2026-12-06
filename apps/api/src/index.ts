// index.ts — process entry point: load config, open the pool, listen, and shut down gracefully.
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { logger } from "./logger.js";
import { HttpMlClient } from "./services/mlClient.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
const ml = new HttpMlClient(config.ML_SERVICE_URL, config.ML_TIMEOUT_MS);
const app = createApp({ config, db, ml });

const server = app.listen(config.API_PORT, () => {
  logger.info("api listening", { port: config.API_PORT, env: config.NODE_ENV });
});

// SIGTERM is what Docker/Kubernetes send before killing a container. Stop accepting new
// connections, let in-flight requests finish, close the pool, then exit.
let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info("shutting down", { signal });
  // Safety net: if something hangs (e.g. a stuck keep-alive socket), exit anyway after 10 s.
  setTimeout(() => process.exit(1), 10_000).unref();
  server.close(async () => {
    await db.end();
    logger.info("shutdown complete");
    process.exit(0);
  });
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
