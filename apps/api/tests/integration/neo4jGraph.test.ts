// neo4jGraph.test.ts — the real Cypher (src/graph/queries.ts) against a real Neo4j.
// Mocks can't catch Cypher mistakes. Every name/id is unique to this run and removed afterwards,
// so the test never touches the seeded graph. Needs Neo4j: `docker compose --profile graph up -d`.
import { randomUUID } from "node:crypto";
import neo4j from "neo4j-driver";
import { afterAll, beforeAll, expect, it } from "vitest";
import { Neo4jGraph } from "../../src/graph/neo4jGraph.js";

const URI = process.env.NEO4J_URI ?? "bolt://localhost:7687";
const USER = process.env.NEO4J_USER ?? "neo4j";
const PASS = process.env.NEO4J_PASSWORD ?? "skillgraph_dev";
const graph = new Neo4jGraph(URI, USER, PASS);
const raw = neo4j.driver(URI, neo4j.auth.basic(USER, PASS), { disableLosslessIntegers: true });

const run = randomUUID().slice(0, 8);
const s = (name: string) => `t${run}-${name}`; // unique skill names for this run
const resumeId = randomUUID();
const jobA = randomUUID();
const jobB = randomUUID();

beforeAll(async () => {
  await graph.ensureConstraints();
  await graph.seedRelated([
    { a: s("ts"), b: s("js"), weight: 0.8 },
    { a: s("js"), b: s("react"), weight: 0.5 },
    { a: s("ts"), b: s("js"), weight: 0.8 }, // listed twice: must NOT create a second edge
  ]);
});
afterAll(async () => {
  await raw.executeQuery(
    "MATCH (n) WHERE (n:Skill AND n.name STARTS WITH $p) OR n.resume_id = $r OR n.job_id IN $j DETACH DELETE n",
    { p: `t${run}-`, r: resumeId, j: [jobA, jobB] },
  );
  await graph.close();
  await raw.close();
});

const count = async (q: string, params: Record<string, unknown>) =>
  (await raw.executeQuery(q, params)).records[0]!.get(0) as number;

it("seeding is idempotent: one RELATED_TO edge per pair, whatever the direction", async () => {
  await graph.seedRelated([{ a: s("js"), b: s("ts"), weight: 0.8 }]); // reversed pair
  expect(
    await count("MATCH (:Skill {name: $a})-[r:RELATED_TO]-(:Skill {name: $b}) RETURN count(r)", {
      a: s("ts"),
      b: s("js"),
    }),
  ).toBe(1);
});

it("upsertCandidate replaces the HAS edges (no leftovers) and reuses Skill nodes", async () => {
  await graph.upsertCandidate(resumeId, [
    { name: s("ts"), level: "advanced", years: 3 },
    { name: s("old") },
  ]);
  await graph.upsertCandidate(resumeId, [
    { name: s("ts"), level: "expert", years: 4 },
    { name: s("go") },
  ]);
  const { records } = await raw.executeQuery(
    "MATCH (:Candidate {resume_id: $id})-[r:HAS]->(k) RETURN k.name AS name, r.level AS level ORDER BY name",
    { id: resumeId },
  );
  expect(records.map((r) => [r.get("name"), r.get("level")])).toEqual([
    [s("go"), null],
    [s("ts"), "expert"],
  ]);
  expect(await count("MATCH (k:Skill {name: $n}) RETURN count(k)", { n: s("ts") })).toBe(1);
});

it("relatedForMissing: 1 hop = edge weight, 2 hops = product of weights", async () => {
  const hits = await graph.relatedForMissing([s("ts")], [s("js"), s("react"), s("nothing")]);
  const byMissing = Object.fromEntries(hits.map((h) => [h.missing, [h.via, h.weight]]));
  expect(byMissing[s("js")]).toEqual([s("ts"), 0.8]);
  expect(byMissing[s("react")]![0]).toBe(s("ts"));
  expect(byMissing[s("react")]![1]).toBeCloseTo(0.4); // 0.8 × 0.5
  expect(byMissing[s("nothing")]).toBeUndefined();
});

it("topJobsForResume ranks only the given jobs by shared skills; delete removes nodes", async () => {
  await graph.upsertJob(jobA, [
    { name: s("ts"), required: true },
    { name: s("go"), required: false },
  ]);
  await graph.upsertJob(jobB, [
    { name: s("go"), required: true },
    { name: s("rust"), required: true },
  ]);
  expect(await graph.topJobsForResume(resumeId, [jobA, jobB], 5)).toEqual([
    { jobId: jobA, shared: 2 },
    { jobId: jobB, shared: 1 },
  ]);
  expect(await graph.topJobsForResume(resumeId, [jobB], 5)).toEqual([{ jobId: jobB, shared: 1 }]);

  await graph.deleteJob(jobA);
  await graph.deleteCandidate(resumeId);
  expect(
    await count("MATCH (n) WHERE n.job_id = $j OR n.resume_id = $r RETURN count(n)", {
      j: jobA,
      r: resumeId,
    }),
  ).toBe(0);
});
