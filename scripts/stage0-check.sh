#!/usr/bin/env bash
# stage0-check.sh — proves the Stage 0 design runs: applies 001_init.sql to a throwaway Postgres
# database, runs the schema tests, then (if Neo4j is up) applies the constraints twice and checks them.
# Needs: docker compose up -d   (and --profile graph for the Neo4j part). Run from the repo root.
set -euo pipefail

cd "$(dirname "$0")/.."
PGUSER="${POSTGRES_USER:-skillgraph}"
CHECK_DB="skillgraph_schema_check"
psql_in() { docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$PGUSER" -q "$@"; }

echo "== Postgres: apply 001_init.sql to a fresh '$CHECK_DB' database =="
psql_in -d postgres -c "DROP DATABASE IF EXISTS $CHECK_DB" -c "CREATE DATABASE $CHECK_DB"
# Same rule as the Stage 1 runner: the whole file in ONE transaction, so a broken migration leaves nothing behind.
psql_in -d "$CHECK_DB" --single-transaction < apps/api/migrations/001_init.sql
echo "migration applied"

echo "== Postgres: schema tests =="
# NOTICE lines go to stderr; keep them and count the PASS lines.
out=$(psql_in -d "$CHECK_DB" < apps/api/tests/schema/001_init.test.sql 2>&1) || { echo "$out"; exit 1; }
echo "$out" | grep -o 'PASS .*'
pg_passed=$(echo "$out" | grep -c 'PASS ')
psql_in -d postgres -c "DROP DATABASE $CHECK_DB"
echo "postgres: $pg_passed passed, 0 failed"

echo "== Neo4j: constraints =="
if ! docker compose ps --status running --services | grep -qx neo4j; then
  echo "neo4j is not running — skipped (start with: docker compose --profile graph up -d)"
  exit 0
fi
NEO_PW="${NEO4J_PASSWORD:-skillgraph_dev}"
cypher() { docker compose exec -T neo4j cypher-shell -u neo4j -p "$NEO_PW" --format plain "$@"; }

# Twice on purpose: IF NOT EXISTS must make the second run a no-op, not an error.
cypher < apps/api/src/graph/constraints.cypher
cypher < apps/api/src/graph/constraints.cypher
echo "PASS constraints file is idempotent (ran twice)"

count=$(cypher "SHOW CONSTRAINTS YIELD name WHERE name IN ['skill_name_unique','candidate_resume_id_unique','job_job_id_unique'] RETURN count(*) AS n" | tail -1)
[ "$count" = "3" ] || { echo "FAIL expected 3 constraints, found $count"; exit 1; }
echo "PASS all 3 uniqueness constraints exist"

cypher "CREATE (:Skill {name: '__stage0_check__'})" >/dev/null
if cypher "CREATE (:Skill {name: '__stage0_check__'})" >/dev/null 2>&1; then
  cypher "MATCH (s:Skill {name: '__stage0_check__'}) DETACH DELETE s" >/dev/null
  echo "FAIL duplicate Skill.name was allowed"; exit 1
fi
cypher "MATCH (s:Skill {name: '__stage0_check__'}) DETACH DELETE s" >/dev/null
echo "PASS duplicate Skill.name is rejected"
echo "neo4j: 3 passed, 0 failed"
