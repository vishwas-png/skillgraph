-- 002_outbox_target.sql — Stage 6: the outbox gets a second consumer (Elasticsearch).
-- One row per (entity, target): Neo4j and Elasticsearch sync independently, so a search outage
-- never blocks or fails graph syncs (and vice versa).
-- The table keeps its historical name; with `target` it is a general-purpose outbox.

ALTER TABLE graph_outbox
    ADD COLUMN target text NOT NULL DEFAULT 'graph' CHECK (target IN ('graph', 'search'));

-- The worker asks for "due pending rows for the targets I can serve": index that exact query.
DROP INDEX graph_outbox_due_idx;
CREATE INDEX graph_outbox_due_idx ON graph_outbox (target, next_run_at) WHERE status = 'pending';
