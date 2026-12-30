# Copyright 2026 Eures Beta
# SPDX-License-Identifier: AGPL-3.0-only OR GPL-3.0-only
"""Apply a small, version-checked patch to our private virtualenv at build time."""

from importlib.metadata import distribution
from pathlib import Path
import shutil
import sys


def patch():
    package = distribution("matrix-synapse")
    storage = Path(package.locate_file("synapse/storage")).resolve()
    if (
        package.version != "1.167.1"
        or not storage.is_relative_to(Path(sys.prefix).resolve())
        or sys.prefix == sys.base_prefix
    ):
        raise RuntimeError(
            "Review the Synapse patch before changing the isolated build"
        )

    changes = {}

    def replace(name, before, after):
        source = storage / name
        code = changes.get(source, source.read_text())
        if code.count(after) == 1:
            return
        if code.count(before) != 1:
            raise RuntimeError(f"Unexpected Synapse source in {name}")
        changes[source] = code.replace(before, after)

    engine = "engines/postgres.py"
    replace(
        engine,
        "import logging\n",
        "import logging\nfrom synapse.storage import tchoupi_locale\n",
    )
    # Keep upstream encoding and version checks. Never set allow_unsafe_locale.
    replace(
        engine,
        '            if collation != "C":',
        """            self.tchoupi = tchoupi_locale.check_database(txn, collation, ctype)
            if self.tchoupi:
                return
            if collation != "C":""",
    )
    replace(
        engine,
        "        if allow_unsafe_locale:\n            return",
        """        if getattr(self, "tchoupi", False):
            return
        if allow_unsafe_locale:
            return""",
    )
    # Synapse normally commits *between* scripts for SQLite compatibility.
    replace(
        engine,
        '        cursor.execute(f"COMMIT; BEGIN TRANSACTION; {script}")',
        """        if getattr(cursor.database_engine, "tchoupi", False):
            cursor.execute(script)
            return
        cursor.execute(f"COMMIT; BEGIN TRANSACTION; {script}")""",
    )
    replace(
        "database.py",
        "        self._do_execute(self.txn.execute, sql, parameters)",
        """        if self.name == "prepare_database" and not parameters and getattr(self.database_engine, "tchoupi", False):
            from synapse.storage.tchoupi_locale import schema_sql
            sql = schema_sql(sql)
        self._do_execute(self.txn.execute, sql, parameters)""",
    )
    replace(
        "prepare_database.py",
        "        cur.close()\n        db_conn.commit()",
        """        if getattr(database_engine, "tchoupi", False):
            from synapse.storage.tchoupi_locale import audit
            audit(cur)
        cur.close()
        db_conn.commit()""",
    )
    replace(
        "background_updates.py",
        "                c.execute(sql)\n\n                if replaces_index is not None:",
        """                c.execute(sql)
                if getattr(conn.engine, "tchoupi", False):
                    from synapse.storage.tchoupi_locale import audit
                    audit(c)

                if replaces_index is not None:""",
    )
    shutil.copyfile(
        Path(__file__).with_name("tchoupi_locale.py"), storage / "tchoupi_locale.py"
    )
    for path, code in changes.items():
        compile(code, str(path), "exec")
        path.write_text(code)


if __name__ == "__main__":
    patch()
