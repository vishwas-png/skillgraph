-- 001_init.test.sql — checks that the schema itself rejects bad data.
-- Run by scripts/stage0-check.sh against a throwaway database that already has 001_init.sql applied.
-- Each check prints "PASS <name>" or stops the script with "FAIL <name>" (psql ON_ERROR_STOP).

\set ON_ERROR_STOP on
SET client_min_messages = notice;

-- Runs a statement and asserts it fails with the given SQLSTATE
-- (23505 unique_violation, 23503 foreign_key_violation, 23514 check_violation, 23502 not_null_violation).
CREATE FUNCTION pg_temp.expect_error(test_name text, stmt text, expected_code text) RETURNS void AS $$
DECLARE got text;
BEGIN
    BEGIN
        EXECUTE stmt;
        got := 'no error';
    EXCEPTION WHEN others THEN
        got := SQLSTATE;   -- the inner block rolls back to a savepoint, so the bad row is gone
    END;
    IF got IS DISTINCT FROM expected_code THEN
        RAISE EXCEPTION 'FAIL %: expected SQLSTATE %, got %', test_name, expected_code, got;
    END IF;
    RAISE NOTICE 'PASS %', test_name;
END $$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.expect_true(test_name text, cond boolean) RETURNS void AS $$
BEGIN
    IF cond IS NOT TRUE THEN
        RAISE EXCEPTION 'FAIL %', test_name;
    END IF;
    RAISE NOTICE 'PASS %', test_name;
END $$ LANGUAGE plpgsql;

-- Fixtures: two users, each with one resume and one job.
INSERT INTO users (id, email, password_hash) VALUES
  ('00000000-0000-0000-0000-00000000000a', 'a@example.com', 'x'),
  ('00000000-0000-0000-0000-00000000000b', 'b@example.com', 'x');
INSERT INTO resumes (id, user_id, title, source, raw_text) VALUES
  ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-00000000000a', 'A resume', 'text', '...'),
  ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b', 'B resume', 'text', '...');
INSERT INTO jobs (id, user_id, title, description) VALUES
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-00000000000a', 'A job', '...'),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-00000000000b', 'B job', '...');
INSERT INTO skills (name) VALUES ('python'), ('javascript');

-- users
SELECT pg_temp.expect_error('duplicate email is rejected',
  $q$INSERT INTO users (email, password_hash) VALUES ('a@example.com', 'x')$q$, '23505');
SELECT pg_temp.expect_error('non-lowercase email is rejected',
  $q$INSERT INTO users (email, password_hash) VALUES ('C@Example.com', 'x')$q$, '23514');

-- resumes / jobs
SELECT pg_temp.expect_error('resume for a missing user is rejected',
  $q$INSERT INTO resumes (user_id, title, source, raw_text)
     VALUES ('00000000-0000-0000-0000-0000000000ff', 't', 'text', '...')$q$, '23503');
SELECT pg_temp.expect_error('unknown resume source is rejected',
  $q$INSERT INTO resumes (user_id, title, source, raw_text)
     VALUES ('00000000-0000-0000-0000-00000000000a', 't', 'docx', '...')$q$, '23514');
SELECT pg_temp.expect_true('job category is nullable',
  (SELECT category IS NULL FROM jobs WHERE id = '00000000-0000-0000-0000-0000000000a2'));

-- skills and junction tables
SELECT pg_temp.expect_error('duplicate skill name is rejected',
  $q$INSERT INTO skills (name) VALUES ('python')$q$, '23505');
SELECT pg_temp.expect_error('non-normalised skill name is rejected',
  $q$INSERT INTO skills (name) VALUES ('Python')$q$, '23514');

INSERT INTO resume_skills (resume_id, skill_id, level, years)
  SELECT '00000000-0000-0000-0000-0000000000a1', id, 'advanced', 3 FROM skills WHERE name = 'python';
INSERT INTO job_skills (job_id, skill_id, required)
  SELECT '00000000-0000-0000-0000-0000000000a2', id, true FROM skills WHERE name = 'python';

SELECT pg_temp.expect_error('same skill twice on one resume is rejected',
  $q$INSERT INTO resume_skills (resume_id, skill_id)
     SELECT '00000000-0000-0000-0000-0000000000a1', id FROM skills WHERE name = 'python'$q$, '23505');
SELECT pg_temp.expect_error('negative years is rejected',
  $q$INSERT INTO resume_skills (resume_id, skill_id, years)
     SELECT '00000000-0000-0000-0000-0000000000a1', id, -1 FROM skills WHERE name = 'javascript'$q$, '23514');
SELECT pg_temp.expect_error('unknown level is rejected',
  $q$INSERT INTO resume_skills (resume_id, skill_id, level)
     SELECT '00000000-0000-0000-0000-0000000000a1', id, 'guru' FROM skills WHERE name = 'javascript'$q$, '23514');
SELECT pg_temp.expect_error('deleting a skill that is in use is rejected',
  $q$DELETE FROM skills WHERE name = 'python'$q$, '23503');

-- match_results
SELECT pg_temp.expect_error('score above 1 is rejected',
  $q$INSERT INTO match_results (user_id, resume_id, job_id, score, breakdown, graph_available)
     VALUES ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a1',
             '00000000-0000-0000-0000-0000000000a2', 1.5, '[]', true)$q$, '23514');
SELECT pg_temp.expect_error('match mixing two users'' resume and job is rejected (DB-level IDOR guard)',
  $q$INSERT INTO match_results (user_id, resume_id, job_id, score, breakdown, graph_available)
     VALUES ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a1',
             '00000000-0000-0000-0000-0000000000b2', 0.5, '[]', true)$q$, '23503');

INSERT INTO match_results (user_id, resume_id, job_id, score, breakdown, graph_available)
  VALUES ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-0000000000a1',
          '00000000-0000-0000-0000-0000000000a2', 0.75, '[{"skill":"python","credit":1}]', true);
SELECT pg_temp.expect_true('valid match is saved with a null explanation',
  (SELECT count(*) = 1 AND bool_and(explanation IS NULL) FROM match_results));

-- graph_outbox
SELECT pg_temp.expect_error('unknown outbox status is rejected',
  $q$INSERT INTO graph_outbox (entity, entity_id, status)
     VALUES ('resume', gen_random_uuid(), 'running')$q$, '23514');
INSERT INTO graph_outbox (entity, entity_id) VALUES ('resume', '00000000-0000-0000-0000-0000000000a1');
SELECT pg_temp.expect_true('outbox row defaults to pending, 0 attempts, due now',
  (SELECT status = 'pending' AND attempts = 0 AND next_run_at <= now() FROM graph_outbox));

-- Cascades: deleting a resume removes its skills and matches, but NOT its outbox row.
DELETE FROM resumes WHERE id = '00000000-0000-0000-0000-0000000000a1';
SELECT pg_temp.expect_true('deleting a resume cascades to resume_skills and match_results',
  (SELECT count(*) = 0 FROM resume_skills) AND (SELECT count(*) = 0 FROM match_results));
SELECT pg_temp.expect_true('outbox row survives the delete so the worker can remove the Neo4j node',
  (SELECT count(*) = 1 FROM graph_outbox));

-- Indexes the access patterns need.
SELECT pg_temp.expect_true('list-mine-newest-first indexes exist',
  (SELECT count(*) = 3 FROM pg_indexes WHERE indexname IN
     ('resumes_user_created_idx', 'jobs_user_created_idx', 'match_results_user_created_idx')));
SELECT pg_temp.expect_true('outbox due index is partial (WHERE status = pending)',
  (SELECT indexdef LIKE '%WHERE (status = ''pending''::text)%' FROM pg_indexes
   WHERE indexname = 'graph_outbox_due_idx'));
