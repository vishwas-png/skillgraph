// index.ts — process entry point: load config, open the pool, listen, and shut down gracefully.
import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPool } from "./db/pool.js";
import { logger } from "./logger.js";
import { HttpMlClient } from "./services/mlClient.js";
import { Neo4jGraph } from "./graph/neo4jGraph.js";
import { EsSearch } from "./search/elastic.js";
import { startOutboxWorker } from "./worker/outbox.js";

const config = loadConfig();
const db = createPool(config.DATABASE_URL);
const ml = new HttpMlClient(config.ML_SERVICE_URL, config.ML_TIMEOUT_MS);
const graph = new Neo4jGraph(config.NEO4J_URI, config.NEO4J_USER, config.NEO4J_PASSWORD);
// Elasticsearch is optional (ES_URL empty = off): it costs ~1 GB of RAM on a 12 GB laptop.
const search = config.ES_URL ? new EsSearch(config.ES_URL, config.ES_TIMEOUT_MS) : null;
const app = createApp({ config, db, ml, graph, search });
search?.ensureIndices().catch((err: unknown) =>
  logger.warn("elasticsearch indices not ensured (search down?)", {
    err: err instanceof Error ? err.message : String(err),
  }),
);

// Constraints are idempotent; if Neo4j is down at startup we log and keep serving (matches fall
// back to exact-only scoring, and the outbox keeps rows pending until Neo4j is back).
// Then run the related-skills query once with dummy names: Neo4j plans (compiles) a query on its
// first run, which took >5 s on a cold, busy laptop and made the first real match fall back to
// exact-only scoring (LEARNING.md → Stage 5 → What broke #3). The plan is cached by query text.
graph
  .ensureConstraints()
  .then(() => graph.relatedForMissing(["__warmup__"], ["__warmup__"]))
  .catch((err: unknown) =>
    logger.warn("neo4j constraints/warm-up failed (graph down?)", {
      err: err instanceof Error ? err.message : String(err),
    }),
  );
// The worker runs inside the API process: simple, and SKIP LOCKED makes several API instances safe.
const stopWorker =
  config.OUTBOX_POLL_MS > 0
    ? startOutboxWorker(
        db,
        { graph, ...(search ? { search: { client: search, ml } } : {}) },
        config.OUTBOX_POLL_MS,
      )
    : async () => {};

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
    await stopWorker(); // let the batch in progress finish before closing its connections
    await graph.close();
    await db.end();
    logger.info("shutdown complete");
    process.exit(0);
  });
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
