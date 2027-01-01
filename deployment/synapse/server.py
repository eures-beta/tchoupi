# Copyright 2026 Eures Beta
# SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only

"""Run a private Tchap homeserver. Supply the Synapse config in anonymous RAM."""

import base64
import hmac
import json
import os
import re
import secrets
import signal
import subprocess
import sys
import time
from contextlib import ExitStack, closing

import psycopg2

from synapse.storage.tchoupi_locale import check_database

from bootstrap import create_admin, wait_for_synapse

SERVER = "tchap-fork-matrix.cleverapps.io"
PRIVATE_DB_HOST = "postgresql-0ffacb54-4cb5-4b60-9c1d-8907bed6c441.m.ng-d054df44-7821-4a14-9449-e3bbfc3579e3.cc-ng.cloud"


# Clever also puts extension schemas on the default search path. Keep the
# application's schema explicit on every connection, including the pool.
POSTGRES_OPTIONS = "-c search_path=public"


def configuration(env):
    def required(name):
        value = env.get(name)
        if not value or not value.strip():
            raise ValueError(f"Missing {name}")
        return value

    root = required("TCHAP_SERVER_SECRET")
    if not re.fullmatch(r"[a-fA-F0-9]{64}", root):
        raise ValueError("TCHAP_SERVER_SECRET requires a 256-bit hex key")

    def derive(purpose):
        key = hmac.digest(
            bytes.fromhex(root), f"{SERVER}/v1/{purpose}".encode(), "sha256"
        )
        return base64.b64encode(key).decode().rstrip("=")

    host = required("CELLAR_ADDON_HOST")
    if not re.fullmatch(r"cellar-[a-z0-9-]+\.services\.clever-cloud\.com", host):
        raise ValueError("Unexpected Cellar endpoint")
    bucket = required("TCHAP_MEDIA_BUCKET")
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]{1,61}[a-z0-9]", bucket):
        raise ValueError("Invalid media bucket")

    database = {
        "user": required("POSTGRESQL_ADDON_USER"),
        "password": required("POSTGRESQL_ADDON_PASSWORD"),
        "host": required("POSTGRESQL_ADDON_HOST"),
        "database": required("POSTGRESQL_ADDON_DB"),
        "port": int(required("POSTGRESQL_ADDON_PORT")),
        "options": POSTGRES_OPTIONS,
        "sslmode": "verify-full",
        "sslrootcert": "/etc/ssl/certs/ca-certificates.crt",
        "cp_min": 1,
        "cp_max": 4,
    }
    if env.get("TCHAP_PRIVATE_POSTGRES") == "1":
        # This dedicated Clever Network Group authenticates and encrypts the
        # private connection with WireGuard, independently of PostgreSQL TLS.
        database.update(host=PRIVATE_DB_HOST, port=8080, sslmode="require")
        database.pop("sslrootcert")
    return {
        "server_name": SERVER,
        "public_baseurl": f"https://{SERVER}/",
        "report_stats": False,
        "listeners": [
            {
                "type": "http",
                "port": 8008,
                "bind_addresses": ["127.0.0.1"],
                "x_forwarded": True,
                "resources": [{"names": ["client"], "compress": False}],
            }
        ],
        "enable_registration": False,
        "allow_guest_access": False,
        "user_directory": {"search_all_users": True},
        "enable_3pid_changes": False,
        "federation_domain_whitelist": [],
        "trusted_key_servers": [],
        "allow_public_rooms_without_auth": False,
        "allow_public_rooms_over_federation": False,
        "url_preview_enabled": False,
        "encryption_enabled_by_default_for_room_type": "all",
        "signing_key": "ed25519 1 " + derive("signing"),
        "macaroon_secret_key": derive("macaroon"),
        "form_secret": derive("form"),
        "database": {
            "name": "psycopg2",
            "args": database,
        },
        "background_updates": {"sleep_enabled": False},
        "caches": {"global_factor": 0.1},
        "max_upload_size": "10M",
        "enable_local_media_storage": False,
        "media_store_path": "/tmp/tchap-media",
        "media_storage_providers": [
            {
                "module": "s3_storage_provider.S3StorageProviderBackend",
                "store_local": True,
                "store_remote": False,
                "store_synchronous": True,
                "config": {
                    "endpoint_url": "https://" + host,
                    "bucket": bucket,
                    "access_key_id": required("CELLAR_ADDON_KEY_ID"),
                    "secret_access_key": required("CELLAR_ADDON_KEY_SECRET"),
                    "region_name": "us-east-1",
                },
            }
        ],
    }


def connection_args(database):
    return {
        key: value
        for key, value in database["args"].items()
        if not key.startswith("cp_")
    }


def wait_for_private_postgres(database):
    """The container can start before the private network route exists."""
    args = connection_args(database)
    if args["host"] != PRIVATE_DB_HOST:
        return
    for delay in (10, 20, 40, None):
        try:
            with closing(psycopg2.connect(**args, connect_timeout=5)):
                return
        except psycopg2.OperationalError as exc:
            transient = (
                "network is unreachable",
                "no route to host",
                "connection refused",
                "timeout expired",
                "connection timed out",
                "temporary failure in name resolution",
            )
            if delay is None or not any(msg in str(exc).lower() for msg in transient):
                raise
            print(f"Waiting {delay}s for private PostgreSQL connectivity", flush=True)
            time.sleep(delay)


def wait_for_schema(database, child, timeout=120):
    """Keep the bootstrap account and public proxy closed during deferred DDL."""
    args = connection_args(database)
    deadline = time.monotonic() + timeout
    with closing(psycopg2.connect(**args, connect_timeout=10)) as conn:
        conn.autocommit = True
        with conn.cursor() as cur:
            cur.execute(
                "SELECT datcollate, datctype FROM pg_database WHERE datname=current_database()"
            )
            collate, ctype = cur.fetchone()
            if (collate, ctype) == ("C", "C"):
                return
            while child.poll() is None:
                cur.execute("SELECT EXISTS (SELECT FROM background_updates)")
                if not cur.fetchone()[0]:
                    check_database(cur, collate, ctype)
                    return
                if time.monotonic() >= deadline:
                    raise TimeoutError("Synapse still has pending background updates")
                time.sleep(0.5)
            raise RuntimeError("Synapse exited before completing migrations")


def stop(child):
    if child.poll() is None:
        child.terminate()
        child.wait(timeout=20)


def start_synapse(config, env, stack):
    with os.fdopen(os.memfd_create("homeserver"), "w+b") as output:
        output.write(json.dumps(config).encode())
        output.seek(0)
        fd = output.fileno()
        child = subprocess.Popen(
            [
                sys.executable,
                "-m",
                "synapse.app.homeserver",
                "-c",
                f"/proc/self/fd/{fd}",
            ],
            env=env,
            pass_fds=(fd,),
        )
        stack.callback(stop, child)
    wait_for_synapse(child, 8008)
    wait_for_schema(config["database"], child)
    return child


def main():
    os.umask(0o077)
    config = configuration(os.environ)
    if sys.argv[1:] not in ([], ["--initialize"]):
        raise SystemExit("Unknown startup mode")
    initialize = sys.argv[1:] == ["--initialize"]
    account = None
    if initialize:
        if sys.stdin.isatty():
            raise SystemExit("Provide the initial account through a secure pipe")
        account = json.load(sys.stdin)
    elif "TCHAP_INITIAL_ADMIN_PASSWORD" in os.environ:
        account = {
            "name": "owner",
            "email": os.environ["TCHAP_INITIAL_ADMIN_EMAIL"],
            "password": os.environ["TCHAP_INITIAL_ADMIN_PASSWORD"],
        }
    env = {"PATH": os.environ["PATH"], "HOME": "/tmp", "PYTHONDONTWRITEBYTECODE": "1"}
    with ExitStack() as stack:

        def shutdown(*_):
            raise SystemExit(0)

        signal.signal(signal.SIGTERM, shutdown)
        wait_for_private_postgres(config["database"])
        if account:
            secret = secrets.token_hex(32)
            temporary = start_synapse(
                {**config, "registration_shared_secret": secret}, env, stack
            )
            create_admin(
                8008,
                SERVER,
                secret,
                account["name"],
                account["email"],
                account["password"],
            )
            stop(temporary)
            if initialize:
                return
        synapse = start_synapse(config, env, stack)
        proxy = subprocess.Popen(["/usr/sbin/nginx", "-c", "/app/nginx.conf"], env=env)
        stack.callback(stop, proxy)
        while proxy.poll() is None and synapse.poll() is None:
            time.sleep(1)
        raise SystemExit("Synapse or proxy exited unexpectedly")


if __name__ == "__main__":
    main()
