# Makefile — short names for common commands. Targets are added stage by stage.
# Windows: `make` is not in Git Bash by default. Install it (`winget install ezwinports.make`)
# or run the command shown after each target directly.

.PHONY: db graph up down search reindex test seed check logs guide-pdf

db:        ## start Postgres only (~512 MB)
	docker compose up -d --wait

graph:     ## start Postgres + Neo4j (~1.5 GB)
	docker compose --profile graph up -d --wait

up:        ## build and start the whole app (~3 GB): http://localhost:3000
	docker compose --profile app up -d --build --wait

down:      ## stop everything, keep data
	docker compose --profile app --profile search down

search:    ## Stage 6: the whole app + Elasticsearch (~3.7 GB), then (re)build the search index
	COMPOSE_ES_URL=http://elasticsearch:9200 docker compose --profile app --profile search up -d --build --wait
	docker compose exec api node dist/search/reindex.js

reindex:   ## rebuild Elasticsearch from Postgres + the knowledge notes (idempotent)
	docker compose exec api node dist/search/reindex.js

seed:      ## Neo4j constraints + curated RELATED_TO edges (idempotent); needs `make up`
	docker compose exec api node dist/graph/seed.js

test:      ## every test suite (needs `make graph` for the API's Postgres/Neo4j tests)
	cd apps/api && npm test
	cd services/ml && python -m pytest
	cd apps/web && npm test

check:     ## Stage 0: apply the schema to a throwaway DB and run the schema tests
	bash scripts/stage0-check.sh

logs:
	docker compose --profile app logs -f --tail=50

guide-pdf: ## rebuild docs/LEARNING.pdf from LEARNING.md (needs: pip install -r scripts/requirements-docs.txt + Chrome/Edge)
	python scripts/build_learning_pdf.py
