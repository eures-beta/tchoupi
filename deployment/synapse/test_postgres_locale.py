# Copyright 2026 Eures Beta
# SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
"""Reproduce the locale failure, then exercise a provisioned DB as a limited role."""

import os
from pathlib import Path
import tempfile
import unittest

import psycopg2
from psycopg2 import sql
from synapse.storage.engines.postgres import IncorrectDatabaseSetup, PostgresEngine

import test_restore
from server import configure_postgres_locale


class LocaleTest(unittest.TestCase):
    def test_isolated_databases(self):
        with tempfile.TemporaryDirectory(dir="../../.tmp") as directory:
            root = Path(directory).resolve()
            with test_restore.temporary_postgres(root) as (socket, run):
                run("createuser", "-D", "-R", "-S", "chat_runtime")
                run(
                    "createdb",
                    "--template=template0",
                    "--locale=en_GB.UTF-8",
                    "--encoding=UTF8",
                    "--owner=chat_runtime",
                    "british",
                )

                def config(name):
                    return {
                        "name": "psycopg2",
                        "args": {
                            "host": socket,
                            "port": 5432,
                            "user": "chat_runtime",
                            "database": name,
                            "cp_min": 1,
                            "cp_max": 4,
                        },
                    }

                def check(name, locale):
                    conn = psycopg2.connect(
                        host=socket, port=5432, user="chat_runtime", dbname=name
                    )
                    try:
                        with conn.cursor() as cur:
                            cur.execute(
                                """SELECT datcollate, datctype, pg_encoding_to_char(encoding),
                                          rolcreatedb, rolsuper, datdba=r.oid
                                   FROM pg_database d, pg_roles r
                                   WHERE datname=current_database() AND rolname=current_user"""
                            )
                            self.assertEqual(
                                cur.fetchone(),
                                (locale, locale, "UTF8", False, False, True),
                            )
                            self.assertEqual(conn.server_version // 10000, 17)
                            cur.execute("SELECT %s::text", ("Équipe — été ☕",))
                            self.assertEqual(cur.fetchone()[0], "Équipe — été ☕")
                        engine = PostgresEngine(config(name))
                        engine.check_database(conn)
                        with conn.cursor() as cur:
                            engine.check_new_database(cur)
                    finally:
                        conn.close()

                with self.assertRaisesRegex(IncorrectDatabaseSetup, "collation"):
                    check("british", "en_GB.UTF-8")
                print("Verified Synapse rejection of en_GB.UTF-8 with UTF8 encoding")
                for name in ("chat", "recovered"):
                    run(
                        "createdb",
                        "--maintenance-db=british",
                        "--template=template0",
                        "--encoding=UTF8",
                        "--lc-collate=C",
                        "--lc-ctype=C",
                        "--owner=chat_runtime",
                        name,
                    )
                    check(name, "C")
                    database = config(name)
                    configure_postgres_locale(database)
                    self.assertNotIn("allow_unsafe_locale", database)
                run(
                    "createdb",
                    "--template=template0",
                    "--encoding=SQL_ASCII",
                    "--locale=C",
                    "--owner=chat_runtime",
                    "legacy_ascii",
                )
                with self.assertRaisesRegex(ValueError, "Unsupported PostgreSQL"):
                    configure_postgres_locale(config("legacy_ascii"))
                print("Verified two UTF8 C/C databases and Unicode as non-admin owner")

                def backup(source="chat", destination="recovered"):
                    dump = source + ".dump"
                    run(
                        "pg_dump",
                        "-U",
                        "chat_runtime",
                        "-Fc",
                        "-f",
                        dump,
                        source,
                    )
                    run(
                        "pg_restore",
                        "-U",
                        "chat_runtime",
                        "--no-owner",
                        "--exit-on-error",
                        "-d",
                        destination,
                        dump,
                    )

                test_restore.RestoreTests().exercise_restore(
                    root, config("chat"), config("recovered"), backup
                )
                print(
                    "Verified real Synapse admin login, registration disabled and encrypted room after restore"
                )

                # Disposable Unix-socket cluster only. Never change the deployed config.
                run(
                    "createdb",
                    "--template=template0",
                    "--locale=en_GB.UTF-8",
                    "--encoding=UTF8",
                    "--owner=chat_runtime",
                    "british_copy",
                )
                british = config("british")
                british_copy = config("british_copy")
                for database in (british, british_copy):
                    self.assertTrue(Path(socket).is_absolute())
                    self.assertEqual(database["args"]["host"], socket)
                    configure_postgres_locale(database)
                    self.assertIs(database["allow_unsafe_locale"], True)
                test_restore.RestoreTests().exercise_restore(
                    root,
                    british,
                    british_copy,
                    lambda: backup("british", "british_copy"),
                )
                print(
                    "Verified synthetic login and room encryption after en_GB restore"
                )
                conn = psycopg2.connect(
                    host=socket, port=5432, user="chat_runtime", dbname="british_copy"
                )
                try:
                    with conn.cursor() as cur:
                        cur.execute(
                            """SELECT count(*), count(*) FILTER (WHERE i.indisunique)
                               FROM pg_index i
                               JOIN pg_class c ON c.oid=i.indexrelid
                               JOIN pg_am a ON a.oid=c.relam
                               WHERE c.relnamespace='public'::regnamespace
                                 AND a.amname='btree'
                                 AND 'pg_catalog."default"'::regcollation=ANY(i.indcollation)"""
                        )
                        indexes, unique = cur.fetchone()
                        self.assertGreater(unique, 0)
                        print(
                            f"B-tree indexes with a default-collation key: {indexes}, unique: {unique}"
                        )
                        with self.assertRaisesRegex(
                            IncorrectDatabaseSetup, "collation"
                        ):
                            PostgresEngine(config("british_copy")).check_database(conn)
                        print("Strict mode still rejects the restored database")
                finally:
                    conn.close()
                self.exercise_column_collation(root, socket, run, config, backup)

    def exercise_column_collation(self, root, socket, run, config, backup):
        # Scope the experiment to empty, disposable local databases, with no extensions.
        original, copy = "explicit_c", "explicit_c_copy"
        for name in (original, copy):
            run(
                "createdb",
                "--template=template0",
                "--locale=en_GB.UTF-8",
                "--encoding=UTF8",
                "--owner=chat_runtime",
                name,
            )

        def db(name):
            database = config(name)
            configure_postgres_locale(database)
            return database

        def connect(name):
            self.assertTrue(Path(socket).is_absolute())
            self.assertIn(name, (original, copy))
            return psycopg2.connect(
                host=socket, port=5432, user="chat_runtime", dbname=name
            )

        with test_restore.local_synapse(root, db(original)):
            pass
        conn = connect(original)
        try:
            with conn, conn.cursor() as cur:
                cur.execute(
                    """SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod)
                       FROM pg_class c JOIN pg_attribute a ON c.oid=a.attrelid
                       WHERE c.relnamespace='public'::regnamespace AND c.relkind='r'
                         AND c.relowner=current_user::regrole AND a.attnum>0 AND NOT a.attisdropped
                         AND a.attcollation='pg_catalog."default"'::regcollation
                       ORDER BY c.relname, a.attnum"""
                )
                changes = {}
                for table, column, pgtype in cur.fetchall():
                    changes.setdefault(table, []).append(
                        sql.SQL(
                            'ALTER COLUMN {} TYPE {} COLLATE pg_catalog."C"'
                        ).format(sql.Identifier(column), sql.SQL(pgtype))
                    )
                print("Fresh synthetic tables with collatable columns:", len(changes))
                for table, actions in changes.items():
                    cur.execute(
                        sql.SQL("ALTER TABLE public.{} {}").format(
                            sql.Identifier(table), sql.SQL(", ").join(actions)
                        )
                    )
        finally:
            conn.close()
        test_restore.RestoreTests().exercise_restore(
            root, db(original), db(copy), lambda: backup(original, copy)
        )
        conn = connect(copy)
        try:
            with conn.cursor() as cur:
                index_audit = """
                       SELECT count(*), count(*) FILTER (WHERE EXISTS (
                           SELECT 1 FROM unnest(i.indcollation) k
                           WHERE k<>0 AND k<>'pg_catalog."C"'::regcollation))
                       FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
                       WHERE c.relnamespace='public'::regnamespace
                         AND EXISTS (SELECT 1 FROM unnest(i.indcollation) k WHERE k<>0)
                """
                cur.execute(index_audit)
                indexes, non_c = cur.fetchone()
                self.assertGreater(indexes, 0)
                self.assertEqual(non_c, 0)
                print(
                    f"Restored indexes with collatable keys: {indexes}, non-C: {non_c}"
                )
                cur.execute(
                    """SELECT count(*) FROM pg_attribute a
                               JOIN pg_class c ON c.oid=a.attrelid
                               WHERE c.relnamespace='public'::regnamespace
                                 AND c.relkind='r' AND a.attnum>0 AND NOT a.attisdropped
                                 AND a.attcollation<>0 AND a.attcollation<>'pg_catalog."C"'::regcollation"""
                )
                self.assertEqual(cur.fetchone()[0], 0)
                # Simulate the risk of a later migration without modifying the server.
                cur.execute("CREATE TABLE public.future_change (value text UNIQUE)")
                cur.execute(index_audit)
                self.assertEqual(cur.fetchone(), (indexes + 1, 1))
                conn.rollback()
                print(
                    "Verified detection of non-C index from a simulated future migration"
                )
                with self.assertRaisesRegex(IncorrectDatabaseSetup, "collation"):
                    PostgresEngine(config(copy)).check_database(conn)
        finally:
            conn.close()


if __name__ == "__main__":
    os.umask(0o077)
    unittest.main(verbosity=2)
