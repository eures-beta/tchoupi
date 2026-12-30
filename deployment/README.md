<!-- Copyright 2026 Eures Beta
SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only -->

# Tchap for Eures Beta

This branch is an independent deployment candidate based on [Tchap Web 4.25.1](https://github.com/tchapgouv/tchap-web-v4/releases/tag/tchap-4.25.1).
It retains the Tchap interface. It uses its own Matrix accounts, directory and keys.
It has no authorization to operate as the French government service. ProConnect,
federation with the national service, mobile push and the official Android app
are outside this configuration. Use the independent web client on mobile.

## Build and check

From the repository root with Node 24, Corepack and pnpm 12.25.1, run each step in order.

```bash
make web-dependencies
make web-build
make web-test-standalone
make web-test
```

Only publish the fresh directory printed by `web-build`. The unprocessed upstream
output still includes the official app associations and metadata. The build checks
the single homeserver, the browser policy and the branding assets. Compare any
failures from the full suite against the identical upstream tag and environment.

From `deployment/synapse` with Python 3.13, uv, libpq development files and PostgreSQL 17 tools on PATH, run the following.

```bash
make server-dependencies
make server-test
make server-smoke
make server-postgres-locale-test
```

The smoke checks run on loopback. A disposable cluster uses an isolated private
Unix socket. Tests create a fictional administrator, dump and restore into a
second database, then check login by email, admin privileges, disabled signup,
expired bootstrap credentials and encryption of a private room. The configuration
test uses the installed Synapse parser, including the S3 provider. It does not
exercise a remote storage service, production TLS or a browser.

### PostgreSQL on Clever Cloud

Prefer UTF8 with `LC_COLLATE=C` and `LC_CTYPE=C` when available. Synapse uses
its normal checks on that database. For a dedicated PostgreSQL 17 database
with the libc locale `en_GB.UTF-8` for both settings, the packaged
server also supports the following narrow compatibility mode. Synapse
sets `search_path=public` on its own connections, even when the provider
adds extension schemas such as `tiger` and `topology` to the database
defaults. Other clients are unaffected. There is no operator switch.

- The image and local installation apply `patch_synapse.py` to Synapse
  1.167.1 in an isolated virtual environment. The build rejects other
  versions. The patch never enables `allow_unsafe_locale`.
- During schema preparation, `pglast` parses SQL and sets an explicit
  `COLLATE pg_catalog."C"` on text, varchar and char columns, including
  arrays, additions and type changes. Indexes inherit it. Scripts share
  a transaction with the final catalog check, so a failed check rolls
  back those migrations.
- Startup checks existing columns, index keys and validity. Partial and
  expression indexes must match reviewed PostgreSQL definitions, including
  the input of `lower(name)`. Extension-owned tables are excluded.
  Concurrent index creation runs outside this transaction. Synapse checks
  it separately. The launcher waits up to 120 seconds for background jobs
  and checks again before bootstrapping an account or starting nginx.
  An interrupted concurrent build may require operator repair.
- Start with an empty database or a verified restore of the same schema.
  Existing English-default text columns are rejected. This patch cannot
  repair old indexes or duplicates. Preserve a backup and investigate a
  rejection before retrying. Do not mix other apps into this schema.

The database defaults remain English. Ad hoc SQL on literals and future
SQL expressions can still use them. A PostgreSQL collation-version warning
still warrants a review with the provider. Never clear it as a substitute
for checking affected objects. Review new migrations and compare the
reference index definitions before upgrading Synapse or PostgreSQL.

The locale test needs `en_GB.UTF-8` on the test host. With Docker, run
the following checks from `deployment/synapse`.

```bash
make server-image-test
make server-glibc-test
```

The first runs Synapse and PostgreSQL on Linux amd64 without external
connectivity during the test and builds the runtime image. The second
uses the local test's schema-only dump. It creates a new volume, builds
indexes and fictional data on Debian Bookworm, then opens the same data
files on Trixie with PostgreSQL 17.12 on both sides. It checks the provider
version change, physical index identity, B-tree integrity, lookups and
uniqueness. It removes its temporary volume at the end. Neither test
connects to Clever Cloud.

## Deployment gates

1. Confirm ownership and exclusive control of both HTTPS names in the web config,
   backend and proxy before sending any credentials. Register a durable server
   name **before** creating any user. The Matrix server name forms part of every
   account and room ID. Changing the server name later requires migration.
2. Use a separate cloud organization. Keep independent operator access, billing
   checks, credentials, buckets, app connections and network rules. Give the
   static site no secrets. Only Synapse gets the two dedicated add-ons.
   Require HTTPS on the edge. Restrict PostgreSQL connections to the app and
   the controlled maintenance path. Confirm the price before provisioning.
3. Create an empty UTF-8 PostgreSQL database with both locale settings equal to
   `C`, or verify all the Clever prerequisites and tests above. Confirm the
   actual schema and a restore on isolated infrastructure before use.
   Verify TLS hostname and CA validation. Use a private Cellar bucket.
   Confirm that unauthenticated list and object reads are denied. Test encrypted
   uploads and successful downloads after a restart. Confirm actual memory
   usage and available connections before inviting a second person.
4. Build the Linux image using only the `deployment/synapse` context. It uses
   port 8080, proxies only selected paths and keeps Synapse on loopback.
   Check the provider's runtime variables for PostgreSQL and Cellar against
   `server.py`. Supply `TCHAP_MEDIA_BUCKET` and an independent 32-byte random
   `TCHAP_SERVER_SECRET` encoded in hex. Store the key in the operator vault.
   It derives the signing, macaroon and form keys. Never replace it on restart.
5. For initial setup only, run the image once in isolated job mode with the
   server entry point's `--initialize` argument, with no public listener and
   no other process using the database. Feed a single JSON object with fields
   `name`, `email` and `password` through a secure pipe from the vault. Verify
   email ownership out of band. Never put credentials in the command, logs or
   image. On partial failure inspect the account first. The operation never
   resets an existing account. The registration secret is process-local.
6. Start the regular service without arguments. Verify HTTPS, health, discovery
   and login. Public requests to the admin and federation endpoints must fail.
   Verify the login destination and absence of external directory calls in the
   browser. Check encrypted room creation, message exchange, logout and key
   recovery on two devices. Keep real conversations off the service until those
   checks and a production-like restore pass.

## Backup and recovery

Back up PostgreSQL and all Cellar objects together at a consistent point with
writes paused. Store encrypted copies separately from the service. Record the
source SHA, dependency lock, server name, database version and a checksummed
object inventory. Protect the vault copy of the server key separately.
An S3 storage provider alone does not provide an independent backup.
End-to-end room keys also require user recovery keys or verified devices.

Rehearse in an isolated environment with external traffic disabled. Use a new
database and private copy of the bucket. Restore the matching server key and
server name, verify counts and object checksums, then test login and retrieval
of a known encrypted message and attachment from a test device. Keep the old
deployment stopped during any real cutover. Roll back to matching code, data,
objects and keys together if validation fails. Never run two writers.
