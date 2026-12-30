# Copyright 2026 Eures Beta
# SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
.DEFAULT_GOAL := help
export UV_CACHE_DIR := $(CURDIR)/../../.tmp/uv
export UV_PYTHON_DOWNLOADS := never

.PHONY: help server-lock server-dependencies server-test server-smoke server-postgres-locale-test
help:
	@echo "server-lock          Resolve production dependencies for Linux"
	@echo "server-dependencies  Prepare an isolated Python environment for local validation"
	@echo "server-test          Validate the server configuration with fictional credentials"
	@echo "server-smoke         Check loopback login after synthetic SQLite and PostgreSQL restores"
	@echo "server-postgres-locale-test  Exercise collations in a disposable PostgreSQL 17 cluster"

server-lock:
	uv pip compile --quiet --python 3.13 --python-platform x86_64-unknown-linux-gnu --generate-hashes --no-emit-index-url --no-header -o requirements.txt requirements.in

server-dependencies:
	uv venv --allow-existing --python 3.13 ../../.tmp/synapse
	uv pip sync --python ../../.tmp/synapse/bin/python --reinstall-package psycopg2 --require-hashes requirements.txt

server-test:
	../../.tmp/synapse/bin/python -B -m unittest -v test_server

server-smoke:
	PATH="/opt/homebrew/opt/postgresql@17/bin:$(PATH)" TEST_POSTGRES=1 ../../.tmp/synapse/bin/python -B -m unittest -v test_restore

server-postgres-locale-test:
	PATH="/opt/homebrew/opt/postgresql@17/bin:$(PATH)" ../../.tmp/synapse/bin/python -B -m unittest -v test_postgres_locale
