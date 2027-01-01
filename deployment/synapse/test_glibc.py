# Copyright 2026 Eures Beta
# SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
"""Keep physical PG17 indexes across a Debian glibc upgrade on a throwaway volume."""

import subprocess

START = r"""
export LC_ALL=C PGHOST=/tmp PGUSER=postgres PGDATABASE=postgres LOCPATH=/tmp/locale
mkdir -p "$LOCPATH"
localedef -i en_GB -f UTF-8 "$LOCPATH/en_GB.UTF-8"
getconf GNU_LIBC_VERSION
postgres --version
if [ "$1" = init ]; then
    initdb --no-sync --auth-local=trust --auth-host=reject --locale=en_GB.UTF-8 --encoding=UTF8 >/dev/null
fi
pg_ctl -w -l /tmp/pg.log -o "-h '' -k /tmp" start
trap 'pg_ctl -m fast -w stop' EXIT
psql -X -v ON_ERROR_STOP=1 -q
"""

SEED = """
RESET search_path;
CREATE EXTENSION amcheck;
DO $$ BEGIN
    IF current_setting('server_version_num') <> '170012' THEN
        RAISE EXCEPTION 'Unexpected PostgreSQL version';
    END IF;
END $$;
INSERT INTO users(name) SELECT '@' || n || suffix || ':chat.invalid'
  FROM generate_series(1,1000) n, unnest(ARRAY['a-b','ab','a_b','É','é','ß','ss']) suffix;
CREATE TABLE saved AS SELECT name, lower(name) AS folded FROM users;
CREATE TABLE original_files AS
  SELECT indexrelid, pg_relation_filenode(indexrelid) AS filenode
  FROM pg_index JOIN pg_class c ON c.oid=indrelid
  WHERE c.relnamespace='public'::regnamespace;
DO $$ BEGIN
    PERFORM bt_index_check(i.indexrelid, true)
      FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
      JOIN pg_am a ON a.oid=c.relam
      WHERE c.relnamespace='public'::regnamespace AND a.amname='btree';
END $$;
""".encode()

VERIFY = """
SELECT version(), datcollversion AS previous, pg_database_collation_actual_version(oid) AS current
  FROM pg_database WHERE datname=current_database();
DO $$
BEGIN
    IF current_setting('server_version_num') <> '170012' THEN
        RAISE EXCEPTION 'Unexpected PostgreSQL version';
    END IF;
    IF (SELECT datcollversion <> pg_database_collation_actual_version(oid)
            FROM pg_database WHERE datname=current_database()) IS NOT TRUE THEN
        RAISE EXCEPTION 'No change in locale provider version';
    END IF;
    IF (SELECT count(*) FROM original_files) < 259 OR EXISTS (
        SELECT FROM original_files WHERE filenode IS DISTINCT FROM pg_relation_filenode(indexrelid)
    ) THEN RAISE EXCEPTION 'Physical indexes were not preserved'; END IF;
    PERFORM bt_index_check(i.indexrelid, true)
      FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
      JOIN pg_am a ON a.oid=c.relam
      WHERE c.relnamespace='public'::regnamespace AND a.amname='btree';
    IF (SELECT count(*) FROM users) <> 7000 THEN RAISE EXCEPTION 'Missing rows'; END IF;
    SET LOCAL enable_seqscan=off;
    IF EXISTS (SELECT FROM saved s WHERE
      (SELECT lower(u.name) FROM users u WHERE u.name=s.name) IS DISTINCT FROM s.folded)
    THEN RAISE EXCEPTION 'Changed lookup'; END IF;
    BEGIN
        INSERT INTO users(name) VALUES ('@1é:chat.invalid');
        RAISE EXCEPTION 'Duplicate insert succeeded';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
END $$;
SELECT count(*) AS preserved_indexes FROM original_files;
""".encode()


def upgrade(schema):
    volume = subprocess.check_output(
        ["docker", "volume", "create", "--label", "tchoupi.test=glibc"], text=True
    ).strip()
    try:
        for image, phase, data in [
            ("postgres:17.12-bookworm", "init", schema + b"\n" + SEED),
            ("postgres:17.12-trixie", "verify", VERIFY),
        ]:
            subprocess.run(
                [
                    "docker",
                    "run",
                    "--rm",
                    "-i",
                    "--network=none",
                    "--user=postgres",
                    "--mount",
                    f"type=volume,source={volume},target=/var/lib/postgresql/data",
                    "--entrypoint",
                    "bash",
                    image,
                    "-ceu",
                    START,
                    "test",
                    phase,
                ],
                input=data,
                check=True,
            )
    finally:
        subprocess.run(
            ["docker", "volume", "rm", volume], check=True, stdout=subprocess.DEVNULL
        )
