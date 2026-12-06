// neo4jGraph.ts — GraphClient backed by Neo4j (official driver). Every call has a timeout, so a
// hung Neo4j fails fast and the match falls back to exact-only scoring.
import neo4j, { type Driver } from "neo4j-driver";
import type { RelatedHit } from "../scoring/computeMatchScore.js";
import type { GraphClient, GraphSkill } from "./graph.js";
import * as Q from "./queries.js";

const TX_TIMEOUT_MS = 5_000;

export class Neo4jGraph implements GraphClient {
  private readonly driver: Driver;

  constructor(uri: string, user: string, password: string) {
    this.driver = neo4j.driver(uri, neo4j.auth.basic(user, password), {
      // Neo4j integers are 64-bit; JS numbers lose precision above 2^53. Our counts are tiny,
      // so plain numbers are simpler than the driver's Integer objects.
      disableLosslessIntegers: true,
      // A stopped Neo4j refuses connections instantly, so these only matter for a slow one.
      // 5 s was too tight: a cold Neo4j took ~7 s for its first connection (What broke #1).
      connectionTimeout: 5_000,
      connectionAcquisitionTimeout: 10_000,
      maxTransactionRetryTime: 5_000,
    });
  }

  async ensureConstraints(): Promise<void> {
    for (const q of Q.CONSTRAINTS) await this.driver.executeQuery(q);
  }

  async seedRelated(edges: { a: string; b: string; weight: number }[]): Promise<void> {
    await this.driver.executeQuery(Q.SEED_RELATED, { edges });
  }

  async relatedForMissing(have: string[], missing: string[]): Promise<RelatedHit[]> {
    if (have.length === 0 || missing.length === 0) return [];
    const { records } = await this.driver.executeQuery(
      Q.RELATED_FOR_MISSING,
      { have, missing },
      { routing: neo4j.routing.READ, transactionConfig: { timeout: TX_TIMEOUT_MS } },
    );
    return records.map((r) => ({
      missing: r.get("missing") as string,
      via: r.get("via") as string,
      weight: r.get("weight") as number,
    }));
  }

  /** Runs several statements in ONE write transaction (all or nothing). */
  private async write(statements: [string, Record<string, unknown>][]): Promise<void> {
    const session = this.driver.session();
    try {
      // executeWrite retries the whole function on transient errors (e.g. a deadlock), which
      // is safe because every statement here is idempotent.
      await session.executeWrite(
        async (tx) => {
          for (const [q, params] of statements) await tx.run(q, params);
        },
        { timeout: TX_TIMEOUT_MS },
      );
    } finally {
      await session.close();
    }
  }

  async upsertCandidate(resumeId: string, skills: GraphSkill[]): Promise<void> {
    const params = {
      id: resumeId,
      skills: skills.map((s) => ({ name: s.name, level: s.level ?? null, years: s.years ?? null })),
    };
    await this.write([
      [Q.MERGE_CANDIDATE, params],
      [Q.DELETE_CANDIDATE_EDGES, params],
      [Q.ADD_CANDIDATE_SKILLS, params],
    ]);
  }

  async deleteCandidate(resumeId: string): Promise<void> {
    await this.write([[Q.DELETE_CANDIDATE, { id: resumeId }]]);
  }

  async upsertJob(jobId: string, skills: GraphSkill[]): Promise<void> {
    const params = {
      id: jobId,
      skills: skills.map((s) => ({ name: s.name, required: s.required ?? true })),
    };
    await this.write([
      [Q.MERGE_JOB, params],
      [Q.DELETE_JOB_EDGES, params],
      [Q.ADD_JOB_SKILLS, params],
    ]);
  }

  async deleteJob(jobId: string): Promise<void> {
    await this.write([[Q.DELETE_JOB, { id: jobId }]]);
  }

  async topJobsForResume(resumeId: string, jobIds: string[], limit: number) {
    if (jobIds.length === 0) return [];
    const { records } = await this.driver.executeQuery(
      Q.TOP_JOBS_FOR_RESUME,
      { resumeId, jobIds, limit: neo4j.int(limit) },
      { routing: neo4j.routing.READ, transactionConfig: { timeout: TX_TIMEOUT_MS } },
    );
    return records.map((r) => ({
      jobId: r.get("jobId") as string,
      shared: r.get("shared") as number,
    }));
  }

  async close(): Promise<void> {
    await this.driver.close();
  }
}
