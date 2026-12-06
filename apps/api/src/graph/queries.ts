// queries.ts — EVERY Cypher query in the app, in one file, so the whole graph model can be read
// (and reviewed in an interview) in one place. Parameters ($x) are always passed separately:
// like SQL, string-building Cypher from user input would allow injection.

/** Uniqueness constraints (also create indexes). IF NOT EXISTS → safe on every startup. */
export const CONSTRAINTS = [
  "CREATE CONSTRAINT skill_name_unique IF NOT EXISTS FOR (s:Skill) REQUIRE s.name IS UNIQUE",
  "CREATE CONSTRAINT candidate_resume_id_unique IF NOT EXISTS FOR (c:Candidate) REQUIRE c.resume_id IS UNIQUE",
  "CREATE CONSTRAINT job_job_id_unique IF NOT EXISTS FOR (j:Job) REQUIRE j.job_id IS UNIQUE",
];

// --- Upsert a candidate (one resume) -----------------------------------------------------------
// Three statements run in ONE write transaction (see neo4jGraph.ts): either the node ends up with
// exactly the new set of HAS edges, or nothing changes. Replacing (delete all, re-add) is simpler
// than diffing old vs new edges, and it's idempotent: running it twice gives the same graph.
export const MERGE_CANDIDATE = "MERGE (c:Candidate {resume_id: $id})";
export const DELETE_CANDIDATE_EDGES = "MATCH (c:Candidate {resume_id: $id})-[r:HAS]->() DELETE r";
// UNWIND turns the list into rows: one round trip for all skills instead of one query each.
// MERGE on the Skill node alone (not the whole pattern), so an existing skill is reused, never
// duplicated; then MERGE the edge between two nodes that now surely exist.
export const ADD_CANDIDATE_SKILLS = `
  MATCH (c:Candidate {resume_id: $id})
  UNWIND $skills AS s
  MERGE (k:Skill {name: s.name})
  MERGE (c)-[r:HAS]->(k)
  SET r.level = s.level, r.years = s.years`;
export const DELETE_CANDIDATE = "MATCH (c:Candidate {resume_id: $id}) DETACH DELETE c";

// --- Upsert a job: same pattern ----------------------------------------------------------------
export const MERGE_JOB = "MERGE (j:Job {job_id: $id})";
export const DELETE_JOB_EDGES = "MATCH (j:Job {job_id: $id})-[r:REQUIRES]->() DELETE r";
export const ADD_JOB_SKILLS = `
  MATCH (j:Job {job_id: $id})
  UNWIND $skills AS s
  MERGE (k:Skill {name: s.name})
  MERGE (j)-[r:REQUIRES]->(k)
  SET r.required = s.required`;
export const DELETE_JOB = "MATCH (j:Job {job_id: $id}) DETACH DELETE j";

// --- Related skills for the missing ones -------------------------------------------------------
// For each missing job skill, which skills the candidate HAS reach it in 1 or 2 RELATED_TO hops?
// The candidate's skills come in as $have (from Postgres), NOT from (:Candidate)-[:HAS]->, so the
// answer is right even if the outbox worker hasn't synced this resume yet.
// Path weight = product of edge weights: 2 hops of 0.8 → 0.64, so far-away skills count less.
// `-[:RELATED_TO*1..2]-` has no arrow: the edge is stored once and read in both directions.
export const RELATED_FOR_MISSING = `
  UNWIND $missing AS m
  MATCH (target:Skill {name: m})
  MATCH path = (target)-[:RELATED_TO*1..2]-(via:Skill)
  WHERE via.name IN $have AND via <> target
  WITH m, via.name AS via, reduce(w = 1.0, r IN relationships(path) | w * r.weight) AS weight
  RETURN m AS missing, via, max(weight) AS weight`;

// --- Top jobs for a resume (pre-filter) --------------------------------------------------------
// Count shared skills between the Candidate and each of the user's jobs ($jobIds comes from
// Postgres, so another user's jobs are never considered). Exact scores are computed afterwards
// in code; this query only narrows the list cheaply.
export const TOP_JOBS_FOR_RESUME = `
  MATCH (c:Candidate {resume_id: $resumeId})-[:HAS]->(s:Skill)<-[:REQUIRES]-(j:Job)
  WHERE j.job_id IN $jobIds
  RETURN j.job_id AS jobId, count(s) AS shared
  ORDER BY shared DESC, jobId
  LIMIT $limit`;

// --- Seed the curated RELATED_TO edges ---------------------------------------------------------
// MERGE on (a)-[:RELATED_TO]-(b) WITHOUT direction matches an existing edge either way round, so
// re-running the seed (or listing a pair as b,a) never creates a second edge.
export const SEED_RELATED = `
  UNWIND $edges AS e
  MERGE (a:Skill {name: e.a})
  MERGE (b:Skill {name: e.b})
  MERGE (a)-[r:RELATED_TO]-(b)
  SET r.weight = e.weight`;
