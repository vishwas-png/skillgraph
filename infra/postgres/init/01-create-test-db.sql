-- 01-create-test-db.sql — creates a second database for integration tests.
-- Tests truncate tables freely, so they must never touch the dev database.
-- Postgres runs files in /docker-entrypoint-initdb.d only when the data volume is empty.
CREATE DATABASE skillgraph_test;
