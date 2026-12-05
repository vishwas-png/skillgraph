// constraints.cypher — Neo4j uniqueness constraints for the skill graph.
// They make MERGE safe: a retried outbox job can never create a second node for the same skill,
// resume or job. Each constraint also creates an index, so MERGE lookups are fast.
// IF NOT EXISTS makes the file idempotent: it can run on every startup.
// In Stage 3 the same statements move into graph/queries.ts; this file is the readable source.

CREATE CONSTRAINT skill_name_unique IF NOT EXISTS
FOR (s:Skill) REQUIRE s.name IS UNIQUE;

CREATE CONSTRAINT candidate_resume_id_unique IF NOT EXISTS
FOR (c:Candidate) REQUIRE c.resume_id IS UNIQUE;

CREATE CONSTRAINT job_job_id_unique IF NOT EXISTS
FOR (j:Job) REQUIRE j.job_id IS UNIQUE;
