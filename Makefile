# Makefile — short names for common commands. Targets are added stage by stage.
# Windows: `make` is not in Git Bash by default. Install it (`winget install ezwinports.make`)
# or run the command shown after each target directly.

.PHONY: db graph down check logs guide-pdf

db:        ## start Postgres only (~512 MB)
	docker compose up -d --wait

graph:     ## start Postgres + Neo4j (~1.5 GB)
	docker compose --profile graph up -d --wait

down:      ## stop everything, keep data
	docker compose --profile graph down

check:     ## Stage 0: apply the schema to a throwaway DB and run the schema tests
	bash scripts/stage0-check.sh

logs:
	docker compose --profile graph logs -f --tail=50

guide-pdf: ## rebuild docs/LEARNING.pdf from LEARNING.md (needs: pip install -r scripts/requirements-docs.txt + Chrome/Edge)
	python scripts/build_learning_pdf.py
