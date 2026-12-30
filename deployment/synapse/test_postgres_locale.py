# Copyright 2026 Eures Beta
# SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
"""Compare Synapse on a native C database and a Clever-like disposable database."""

from contextlib import closing
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

import psycopg2
from synapse.storage.database import LoggingDatabaseConnection
from synapse.storage.prepare_database import prepare_database
from synapse.storage.engines.postgres import IncorrectDatabaseSetup, PostgresEngine
from synapse.storage.tchoupi_locale import (
    UnsafeSchema,
    audit,
    schema_sql,
    REVIEWED_INDEXES,
    check_database,
)

import test_restore
from server import POSTGRES_OPTIONS, wait_for_schema


def database(socket, name):
    return {
        "name": "psycopg2",
        "args": {
            "host": socket,
            "port": 5432,
            "user": "chat_runtime",
            "database": name,
            "options": POSTGRES_OPTIONS,
            "cp_min": 1,
            "cp_max": 4,
        },
    }


def connect(socket, name):
    return psycopg2.connect(
        host=socket,
        user="chat_runtime",
        dbname=name,
        port=5432,
        options=POSTGRES_OPTIONS,
    )


class LocaleTest(unittest.TestCase):
    def test_isolated_databases(self):
        with tempfile.TemporaryDirectory(dir="../../.tmp") as directory:
            root = Path(directory).resolve()
            with test_restore.temporary_postgres(root) as (socket, run):
                run("createuser", "-D", "-R", "-S", "chat_runtime")

                def create(name, locale, encoding="UTF8"):
                    run(
                        "createdb",
                        "--template=template0",
                        "--locale=" + locale,
                        "--encoding=" + encoding,
                        "--owner=chat_runtime",
                        name,
                    )

                create("legacy", "C", "SQL_ASCII")
                with closing(connect(socket, "legacy")) as conn:
                    with self.assertRaisesRegex(IncorrectDatabaseSetup, "encoding"):
                        PostgresEngine(database(socket, "legacy")).check_database(conn)
                create("failed_upgrade", "en_GB.UTF-8")
                self.check_failed_upgrade(socket)
                results = []
                for name, locale in (("native", "C"), ("british", "en_GB.UTF-8")):
                    restored = name + "_copy"
                    for db in (name, restored):
                        create(db, locale)
                        if locale != "C":
                            run(
                                "psql",
                                "-X",
                                "-v",
                                "ON_ERROR_STOP=1",
                                "-d",
                                db,
                                "-c",
                                "CREATE SCHEMA tiger AUTHORIZATION chat_runtime; CREATE SCHEMA topology AUTHORIZATION chat_runtime",
                                "-c",
                                f"ALTER DATABASE {db} SET search_path=public,tiger,topology",
                            )
                            with closing(
                                psycopg2.connect(
                                    host=socket,
                                    user="chat_runtime",
                                    dbname=db,
                                    port=5432,
                                )
                            ) as unscoped:
                                with self.assertRaises(UnsafeSchema):
                                    PostgresEngine(database(socket, db)).check_database(
                                        unscoped
                                    )
                        with closing(connect(socket, db)) as conn, conn.cursor() as cur:
                            cur.execute(
                                """SELECT datcollate, datctype, rolcreatedb, rolsuper
                                FROM pg_database, pg_roles WHERE datname=current_database()
                                AND rolname=current_user"""
                            )
                            self.assertEqual(
                                cur.fetchone(), (locale, locale, False, False)
                            )
                            self.assertEqual(conn.server_version // 10000, 17)
                            engine = PostgresEngine(database(socket, db))
                            engine.check_database(conn)
                            self.assertEqual(engine.tchoupi, locale != "C")
                            self.assertFalse(engine.config.get("allow_unsafe_locale"))
                            engine.check_new_database(cur)

                    def backup():
                        run(
                            "pg_dump",
                            "-U",
                            "chat_runtime",
                            "--exclude-schema=tiger",
                            "--exclude-schema=topology",
                            "-Fc",
                            "-f",
                            name + ".dump",
                            name,
                        )
                        run(
                            "pg_restore",
                            "-U",
                            "chat_runtime",
                            "--no-owner",
                            "--exit-on-error",
                            "-d",
                            restored,
                            name + ".dump",
                        )

                    matches = test_restore.RestoreTests().exercise_restore(
                        root, database(socket, name), database(socket, restored), backup
                    )
                    with closing(
                        connect(socket, restored)
                    ) as conn, conn.cursor() as cur:
                        if locale == "C":
                            with test_restore.local_synapse(
                                root, database(socket, restored)
                            ):
                                for _ in range(120):
                                    cur.execute(
                                        "SELECT count(*) FROM background_updates"
                                    )
                                    if not cur.fetchone()[0]:
                                        break
                                    time.sleep(0.25)
                                else:
                                    self.fail("Reference migrations did not finish")
                            cur.execute(
                                """SELECT pg_get_indexdef(i.indexrelid) FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
                                WHERE c.relnamespace='public'::regnamespace AND (i.indpred IS NOT NULL OR i.indexprs IS NOT NULL)"""
                            )
                            self.assertLessEqual(
                                {row[0] for row in cur.fetchall()}, REVIEWED_INDEXES
                            )
                        results.append((matches, self.compare_queries(cur)))
                        conn.rollback()
                        if locale != "C":
                            self.check_schema(conn, cur)
                            if os.environ.get("TEST_GLIBC") == "1":
                                from test_glibc import upgrade

                                run(
                                    "pg_dump",
                                    "-U",
                                    "chat_runtime",
                                    "--schema-only",
                                    "--no-owner",
                                    "--no-acl",
                                    "-f",
                                    "schema.sql",
                                    restored,
                                )
                                upgrade((root / "schema.sql").read_bytes())
                self.assertEqual(*results)
                print(
                    "Verified native and Clever-like restores, lookups and uniqueness"
                )

    def check_failed_upgrade(self, socket):
        # Exercise the actual Synapse transaction boundary across two scripts.
        name = "failed_upgrade"
        engine = PostgresEngine(database(socket, name))
        with closing(connect(socket, name)) as conn, conn.cursor() as cur:
            engine.check_database(conn)
            logged = LoggingDatabaseConnection(
                conn=conn,
                engine=engine,
                default_txn_name="startup",
                server_name="chat.invalid",
            )

            def future_delta(txn, db_engine, **kwargs):
                db_engine.executescript(txn, "CREATE TABLE first_delta (value text)")
                db_engine.executescript(
                    txn, 'CREATE INDEX bad ON first_delta (value COLLATE "default")'
                )

            with patch(
                "synapse.storage.prepare_database._setup_new_database", future_delta
            ):
                with self.assertRaisesRegex(UnsafeSchema, "non-C index"):
                    prepare_database(logged, engine, None)
            cur.execute(
                "SELECT to_regclass('first_delta'),to_regclass('schema_version')"
            )
            self.assertEqual(cur.fetchone(), (None, None))

            cur.execute("CREATE TABLE old_schema (value text UNIQUE)")
            conn.commit()
            with self.assertRaisesRegex(UnsafeSchema, "Non-C column"):
                engine.check_database(conn)
            cur.execute("CREATE TABLE background_updates (id integer)")
            cur.execute("INSERT INTO background_updates VALUES (1)")
            conn.commit()
            with self.assertRaisesRegex(TimeoutError, "pending"):
                wait_for_schema(
                    database(socket, name),
                    Mock(**{"poll.return_value": None}),
                    timeout=0,
                )

    def test_refuse_unknown_contexts(self):
        for pair in [("en_US.UTF-8", "en_US.UTF-8"), ("C", "en_GB.UTF-8")]:
            with self.assertRaises(UnsafeSchema):
                check_database(None, *pair)
        for settings in [
            ("UTF8", "i", 17, ["public"]),
            ("UTF8", "c", 18, ["public"]),
            ("UTF8", "c", 17, ["custom", "public"]),
        ]:
            cur = Mock()
            cur.fetchone.return_value = settings
            with self.assertRaises(UnsafeSchema):
                check_database(cur, "en_GB.UTF-8", "en_GB.UTF-8")
        for sql in ["COMMIT", 'CREATE TABLE suspicious (x text COLLATE "default")']:
            with self.assertRaises(UnsafeSchema):
                schema_sql(sql)

    def compare_queries(self, cur):
        names = [
            "@owner:chat.invalid",
            "@a-b:chat.invalid",
            "@ab:chat.invalid",
            "@a_b:chat.invalid",
            "@Équipe:chat.invalid",
            "@équipe:chat.invalid",
        ]
        for name in names[1:]:
            cur.execute("INSERT INTO users (name) VALUES (%s)", (name,))
        cur.execute("SELECT name,lower(name) FROM users ORDER BY name")
        values = cur.fetchall()
        for indexed in (True, False):
            cur.execute("SET LOCAL enable_seqscan = " + ("off" if indexed else "on"))
            cur.execute("SET LOCAL enable_indexscan = " + ("on" if indexed else "off"))
            cur.execute("SET LOCAL enable_bitmapscan = off")
            for name in names:
                cur.execute("SELECT name FROM users WHERE name=%s", (name,))
                self.assertEqual(cur.fetchall(), [(name,)])
        with self.assertRaises(psycopg2.errors.UniqueViolation):
            cur.execute("INSERT INTO users (name) VALUES (%s)", (names[0],))
        return values

    def check_schema(self, conn, cur):
        cur.execute("SELECT count(*) FROM background_updates")
        self.assertEqual(cur.fetchone(), (0,))
        audit(cur)
        cur.execute(
            """SELECT count(*) FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
                WHERE c.relnamespace='public'::regnamespace
                AND 'pg_catalog."C"'::regcollation=ANY(i.indcollation)"""
        )
        count = cur.fetchone()[0]
        self.assertGreaterEqual(count, 259)
        print(f"Audited {count} C indexes after all background jobs")
        cur.execute(schema_sql("""
            CREATE TABLE migration_probe (key text UNIQUE, tags text[], n int);
            ALTER TABLE migration_probe ADD COLUMN label varchar(50);
            ALTER TABLE migration_probe ALTER COLUMN label TYPE text;
        """))
        audit(cur)
        cur.execute("ALTER TABLE migration_probe ADD COLUMN unguarded text")
        with self.assertRaisesRegex(UnsafeSchema, "Non-C column"):
            audit(cur)
        conn.rollback()
        cur.execute("DROP INDEX users_lower_name")
        cur.execute(
            'CREATE INDEX users_lower_name ON users ((lower(name COLLATE "default")) COLLATE "C")'
        )
        with self.assertRaisesRegex(UnsafeSchema, "Unreviewed"):
            audit(cur)
        conn.rollback()


if __name__ == "__main__":
    unittest.main(verbosity=2)
