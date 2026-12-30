# Copyright 2026 Eures Beta
# SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only

FROM python:3.13-slim-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev libpq-dev \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt ./
RUN python -m venv /opt/synapse && /opt/synapse/bin/pip install --no-cache-dir --require-hashes -r requirements.txt \
    && /opt/synapse/bin/pip check
COPY patch_synapse.py tchoupi_locale.py ./
RUN /opt/synapse/bin/python -B patch_synapse.py

FROM python:3.13-slim-bookworm AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates nginx-light libpq5 \
    && rm -rf /var/lib/apt/lists/* && useradd --system --uid 10001 --no-create-home tchap
WORKDIR /app
COPY --from=build /opt/synapse /opt/synapse
COPY server.py bootstrap.py nginx.conf ./
USER 10001
RUN /usr/sbin/nginx -t -c /app/nginx.conf && /opt/synapse/bin/python -B -c "import server, synapse.app.homeserver, psycopg2, s3_storage_provider"
EXPOSE 8080
CMD ["/opt/synapse/bin/python", "-B", "server.py"]

# Only the explicit integration target gets the database and test fixtures.
FROM postgres:17.12-bookworm AS integration
COPY --from=runtime /usr/local/ /usr/local/
COPY --from=runtime /opt/synapse/ /opt/synapse/
RUN ldconfig && localedef -i en_GB -f UTF-8 en_GB.UTF-8 && mkdir -p /work/.tmp && chown postgres /work/.tmp
WORKDIR /work/deployment/synapse
COPY --from=runtime /app/ ./
COPY test_server.py test_restore.py test_postgres_locale.py ./
USER postgres
RUN --network=none /opt/synapse/bin/python -B -m unittest -v test_postgres_locale

FROM runtime AS production
