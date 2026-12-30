# Copyright 2026 Eures Beta
# SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
"""PostgreSQL 17 compatibility for the dedicated Tchoupi database."""

from pglast import ast, parse_sql
from pglast.stream import RawStream


class UnsafeSchema(RuntimeError):
    pass


# PG17 deparses expressions consistently. Check definitions as well as result
# collations: lower(name COLLATE "default") COLLATE "C" has a misleading key.
REVIEWED_INDEXES = {
    "CREATE INDEX current_state_events_members_room_index ON public.current_state_events USING btree (room_id, membership) WHERE (type = 'm.room.member'::text)",
    "CREATE INDEX device_lists_changes_in_room_inserted_ts_idx ON public.device_lists_changes_in_room USING btree (inserted_ts) WHERE (inserted_ts IS NOT NULL)",
    "CREATE INDEX device_lists_changes_in_room_unconverted_idx ON public.device_lists_changes_in_room USING btree (user_id, device_id, room_id, stream_id) WHERE (NOT converted_to_destinations)",
    "CREATE INDEX events_jump_to_date_idx ON public.events USING btree (room_id, origin_server_ts) WHERE (NOT outlier)",
    "CREATE INDEX local_media_repository_sha256 ON public.local_media_repository USING btree (sha256) WHERE (sha256 IS NOT NULL)",
    "CREATE INDEX received_ts_idx ON public.events USING btree (received_ts) WHERE (type = 'm.room.member'::text)",
    "CREATE INDEX remote_media_cache_sha256 ON public.remote_media_cache USING btree (sha256) WHERE (sha256 IS NOT NULL)",
    "CREATE INDEX sliding_sync_connection_lazy_members_conn_pos_idx ON public.sliding_sync_connection_lazy_members USING btree (connection_position) WHERE (connection_position IS NOT NULL)",
    "CREATE INDEX sliding_sync_connections_last_used_ts_idx ON public.sliding_sync_connections USING btree (last_used_ts) WHERE (last_used_ts IS NOT NULL)",
    "CREATE INDEX current_state_events_member_index ON public.current_state_events USING btree (state_key) WHERE (type = 'm.room.member'::text)",
    "CREATE INDEX delayed_events_room_state_event_idx ON public.delayed_events USING btree (room_id, event_type, state_key) WHERE (state_key IS NOT NULL)",
    "CREATE INDEX device_lists_changes_in_stream_id_unconverted ON public.device_lists_changes_in_room USING btree (stream_id) WHERE (NOT converted_to_destinations)",
    "CREATE INDEX event_contains_url_index ON public.events USING btree (room_id, topological_ordering, stream_ordering) WHERE ((contains_url = true) AND (outlier = false))",
    "CREATE INDEX event_push_actions_highlights_index ON public.event_push_actions USING btree (user_id, room_id, topological_ordering, stream_ordering) WHERE (highlight = 1)",
    "CREATE INDEX event_push_actions_stream_highlight_index ON public.event_push_actions USING btree (highlight, stream_ordering) WHERE (highlight = 0)",
    "CREATE INDEX local_media_repository_url_idx ON public.local_media_repository USING btree (created_ts) WHERE (url_cache IS NOT NULL)",
    "CREATE INDEX presence_stream_state_not_offline_idx ON public.presence_stream USING btree (state) WHERE (state <> 'offline'::text)",
    "CREATE UNIQUE INDEX receipts_graph_unique_index ON public.receipts_graph USING btree (room_id, receipt_type, user_id) WHERE (thread_id IS NULL)",
    "CREATE UNIQUE INDEX receipts_linearized_unique_index ON public.receipts_linearized USING btree (room_id, receipt_type, user_id) WHERE (thread_id IS NULL)",
    "CREATE INDEX redactions_have_censored_ts ON public.redactions USING btree (received_ts) WHERE (NOT have_censored)",
    "CREATE INDEX refresh_tokens_next_token_id ON public.refresh_tokens USING btree (next_token_id) WHERE (next_token_id IS NOT NULL)",
    "CREATE INDEX room_memberships_user_room_forgotten ON public.room_memberships USING btree (user_id, room_id) WHERE (forgotten = 1)",
    "CREATE INDEX sliding_sync_connection_lazy_members_pos_idx ON public.sliding_sync_connection_lazy_members USING btree (connection_key, connection_position) WHERE (connection_position IS NOT NULL)",
    "CREATE UNIQUE INDEX worker_read_write_locks_write ON public.worker_read_write_locks USING btree (lock_name, lock_key) WHERE write_lock",
    "CREATE INDEX users_lower_name ON public.users USING btree (lower(name))",
}

TABLES = """
    SELECT c.oid, c.relname
    FROM pg_class c
    WHERE c.relnamespace = 'public'::regnamespace
      AND c.relkind IN ('r', 'p', 'm')
      AND NOT EXISTS (
          SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass
            AND d.objid = c.oid AND d.deptype = 'e'
      )
"""


def audit(cur):
    """Check all application objects regardless of who restored them."""
    cur.execute(f"""
        WITH tables AS ({TABLES})
        SELECT t.relname, a.attname FROM tables t
        JOIN pg_attribute a ON a.attrelid=t.oid
        WHERE a.attnum>0 AND NOT a.attisdropped AND a.attcollation<>0
          AND a.attcollation<>'pg_catalog."C"'::regcollation
        LIMIT 1
    """)
    bad = cur.fetchone()
    if bad:
        raise UnsafeSchema(f"Non-C column in {bad[0]}.{bad[1]}")

    cur.execute(f"""
        WITH tables AS ({TABLES})
        SELECT idx.relname, i.indisvalid AND i.indisready AND i.indislive,
               NOT EXISTS (SELECT FROM unnest(i.indcollation) k
                           WHERE k<>0 AND k<>'pg_catalog."C"'::regcollation),
               CASE WHEN i.indpred IS NOT NULL OR i.indexprs IS NOT NULL
                    THEN pg_get_indexdef(i.indexrelid) END
        FROM tables t JOIN pg_index i ON i.indrelid=t.oid
        JOIN pg_class idx ON idx.oid=i.indexrelid
    """)
    for name, valid, safe, definition in cur.fetchall():
        if not valid or not safe:
            raise UnsafeSchema(f"Invalid or non-C index {name}")
        if definition and definition not in REVIEWED_INDEXES:
            raise UnsafeSchema(f"Unreviewed expression or predicate in {name}")


def check_database(cur, collate, ctype):
    if (collate, ctype) == ("C", "C"):
        return False
    if (collate, ctype) != ("en_GB.UTF-8", "en_GB.UTF-8"):
        raise UnsafeSchema("Unsupported PostgreSQL locale")
    cur.execute("""
        SELECT pg_encoding_to_char(encoding), datlocprovider,
               current_setting('server_version_num')::integer / 10000,
               current_schemas(false)
        FROM pg_database WHERE datname=current_database()
    """)
    if cur.fetchone() != ("UTF8", "c", 17, ["public"]):
        raise UnsafeSchema(
            "Expected dedicated UTF8 PostgreSQL 17 libc database with public search path"
        )
    audit(cur)
    return True


def schema_sql(script):
    """Transform column definitions only, including ADD COLUMN and ALTER TYPE."""
    statements = parse_sql(script)
    output = []
    for raw in statements:
        stmt = raw.stmt
        if isinstance(stmt, ast.TransactionStmt):
            raise UnsafeSchema("A migration may not end the guarded transaction")
        if isinstance(stmt, ast.CreateStmt):
            columns = stmt.tableElts or ()
        elif isinstance(stmt, ast.AlterTableStmt):
            columns = [cmd.def_ for cmd in stmt.cmds]
        else:
            columns = ()
        changed = False
        for col in columns:
            if not isinstance(col, ast.ColumnDef) or not col.typeName:
                continue
            if col.collClause:
                raise UnsafeSchema("Review explicit collation in Synapse migration")
            names = tuple(n.sval for n in col.typeName.names)
            if names[:-1] in ((), ("pg_catalog",)) and names[-1] in {
                "text",
                "varchar",
                "bpchar",
            }:
                col.collClause = ast.CollateClause(
                    collname=(ast.String(sval="pg_catalog"), ast.String(sval="C"))
                )
                changed = True
        if changed:
            output.append(RawStream()(stmt))
        else:
            start = raw.stmt_location
            end = start + raw.stmt_len if raw.stmt_len else None
            output.append(script[start:end])
    return ";\n".join(output)
