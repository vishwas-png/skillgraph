-- 001_init.sql — the whole v1 Postgres schema.
-- Postgres is the source of truth: Neo4j (and Elasticsearch later) are rebuilt from these tables.
-- The Stage 1 migration runner wraps this file in one transaction and records it in schema_migrations.

-- gen_random_uuid() is built into Postgres 13+, so no extension is needed.

-- ---------------------------------------------------------------------------
-- users
-- ---------------------------------------------------------------------------
CREATE TABLE users (
    id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    -- The app lowercases email before insert; the CHECK makes the DB refuse anything else,
    -- so the UNIQUE constraint can't be bypassed with "A@x.com" vs "a@x.com".
    email         text        NOT NULL UNIQUE CHECK (email = lower(email) AND length(email) <= 254),
    password_hash text        NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- resumes and jobs: both belong to one user
-- ---------------------------------------------------------------------------
CREATE TABLE resumes (
    id         uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title      text        NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    source     text        NOT NULL CHECK (source IN ('pdf', 'text')),
    raw_text   text        NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    -- Lets match_results use a composite FK (resume_id, user_id): the DB itself refuses
    -- a match that pairs one user's resume with another user's job.
    UNIQUE (id, user_id)
);
-- "List my resumes, newest first": one index scan, no sort.
CREATE INDEX resumes_user_created_idx ON resumes (user_id, created_at DESC);

CREATE TABLE jobs (
    id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       text        NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
    company     text,
    description text        NOT NULL,
    -- Filled by the Stage 7 classifier. Nullable because classification is optional.
    category    text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (id, user_id)
);
CREATE INDEX jobs_user_created_idx ON jobs (user_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- skills: one row per canonical (normalised) skill name, shared by all users
-- ---------------------------------------------------------------------------
CREATE TABLE skills (
    -- bigint identity, not uuid: skill ids never appear in URLs, and the junction
    -- tables below hold millions of these, so a smaller key keeps their indexes smaller.
    id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    -- Already normalised by the ML service ("javascript", not "JS").
    name text   NOT NULL UNIQUE CHECK (name = lower(name) AND length(name) BETWEEN 1 AND 100)
);

-- Junction table: level and years describe the LINK (this person's Python), not the skill.
CREATE TABLE resume_skills (
    resume_id uuid   NOT NULL REFERENCES resumes(id) ON DELETE CASCADE,
    -- RESTRICT: deleting a skill that is still in use is a bug, not a cleanup.
    skill_id  bigint NOT NULL REFERENCES skills(id) ON DELETE RESTRICT,
    level     text   CHECK (level IN ('beginner', 'intermediate', 'advanced', 'expert')),
    years     numeric(4,1) CHECK (years >= 0 AND years <= 60),
    PRIMARY KEY (resume_id, skill_id)   -- a resume lists a skill at most once
);
-- The PK covers "skills of resume X"; this covers the reverse, "resumes with skill Y".
CREATE INDEX resume_skills_skill_idx ON resume_skills (skill_id);

CREATE TABLE job_skills (
    job_id   uuid    NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    skill_id bigint  NOT NULL REFERENCES skills(id) ON DELETE RESTRICT,
    -- required = weight 2 in the score, nice-to-have = weight 1.
    required boolean NOT NULL DEFAULT true,
    PRIMARY KEY (job_id, skill_id)
);
CREATE INDEX job_skills_skill_idx ON job_skills (skill_id);

-- ---------------------------------------------------------------------------
-- match_results: a saved snapshot of one score
-- ---------------------------------------------------------------------------
CREATE TABLE match_results (
    id              uuid         PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id         uuid         NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    resume_id       uuid         NOT NULL,
    job_id          uuid         NOT NULL,
    score           numeric(5,4) NOT NULL CHECK (score >= 0 AND score <= 1),
    -- Per-skill snapshot for display only. We never filter or join on it, so jsonb is fine.
    breakdown       jsonb        NOT NULL,
    -- Nullable: if the LLM explanation fails we still save the match (graceful degradation).
    explanation     text,
    -- false = Neo4j was down, so only exact matches were scored.
    graph_available boolean      NOT NULL,
    created_at      timestamptz  NOT NULL DEFAULT now(),
    -- Composite FKs: the resume AND the job must belong to this same user.
    FOREIGN KEY (resume_id, user_id) REFERENCES resumes (id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (job_id, user_id)    REFERENCES jobs    (id, user_id) ON DELETE CASCADE
);
CREATE INDEX match_results_user_created_idx ON match_results (user_id, created_at DESC);
-- Postgres does not index FK columns automatically; these make the cascading deletes fast.
CREATE INDEX match_results_resume_idx ON match_results (resume_id);
CREATE INDEX match_results_job_idx    ON match_results (job_id);

-- ---------------------------------------------------------------------------
-- graph_outbox: "Neo4j must catch up with this entity", written in the SAME
-- transaction as the resume/job. The Stage 3 worker drains it.
-- ---------------------------------------------------------------------------
CREATE TABLE graph_outbox (
    id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    entity       text        NOT NULL CHECK (entity IN ('resume', 'job')),
    -- No FK on purpose: the row must outlive a deleted resume, so the worker can
    -- see "no longer in Postgres" and delete the node from Neo4j.
    entity_id    uuid        NOT NULL,
    status       text        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'done', 'failed')),
    attempts     int         NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    last_error   text,
    -- Exponential backoff: after a failure the worker pushes this into the future.
    next_run_at  timestamptz NOT NULL DEFAULT now(),
    created_at   timestamptz NOT NULL DEFAULT now(),
    processed_at timestamptz
);
-- Partial index: the worker only ever looks for due pending rows, and done rows pile up.
CREATE INDEX graph_outbox_due_idx ON graph_outbox (next_run_at) WHERE status = 'pending';
