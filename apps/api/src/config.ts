// config.ts — reads every environment variable once, validates it with zod, and exports a typed object.
// Why: a missing JWT_SECRET should crash at startup with a clear message, not fail on the first login.
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  // A short secret makes HS256 brute-forceable offline, so refuse anything under 32 chars.
  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  JWT_EXPIRES_IN: z.string().default("1h"),
  // bcrypt cost: each +1 doubles hashing time. 12 ≈ 250 ms on a laptop; tests use 4 to stay fast.
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  CORS_ORIGIN: z.string().default("http://localhost:3000"),
  ML_SERVICE_URL: z.string().default("http://localhost:8000"),
  ML_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  NEO4J_URI: z.string().default("bolt://localhost:7687"),
  NEO4J_USER: z.string().default("neo4j"),
  NEO4J_PASSWORD: z.string().default("skillgraph_dev"),
  // 0 turns the outbox worker off (tests drive it by hand).
  OUTBOX_POLL_MS: z.coerce.number().int().min(0).default(2_000),
  // Stage 6. Empty = search features off (similar jobs fall back to Postgres; advice retrieves
  // notes by skill name). Elasticsearch is optional because it costs ~1 GB of RAM.
  ES_URL: z.string().default(""),
  ES_TIMEOUT_MS: z.coerce.number().int().positive().default(3_000),
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${problems.join("\n")}`);
  }
  return parsed.data;
}
