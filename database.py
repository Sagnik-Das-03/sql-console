"""Opens SQLite files and runs SQL on them. Knows nothing about the web page."""

import csv
import io
import re
import sqlite3
import time
from contextlib import closing
from pathlib import Path
from urllib.parse import quote

MAX_ROWS = 1000
QUERY_SECONDS = 60
EXPORT_SECONDS = 300
JS_SAFE_INT = 2**53 - 1

# Whitespace, comments and stray semicolons before the real start of a statement.
_FILLER = re.compile(r"(?:\s|;|--[^\n]*(?:\n|\Z)|/\*.*?(?:\*/|\Z))*", re.DOTALL)


class ConsoleError(Exception):
    """A problem worth showing to the user as it is."""


def check_file(path):
    file = Path(path.strip().strip('"')).expanduser()
    if not path.strip() or not file.is_file():
        raise ConsoleError(f"File not found: {path}")
    file = file.resolve()
    try:
        with file.open("rb") as handle:
            header = handle.read(16)
    except OSError as error:
        raise ConsoleError(f"Cannot read {file.name}: {error.strerror}") from error
    # A zero-byte file is a valid, empty SQLite database.
    if header and header != b"SQLite format 3\x00":
        raise ConsoleError(f"{file.name} is not a SQLite database (or it is encrypted).")
    return file


def connect(path, write=False):
    file = check_file(path)
    location = file.as_posix()
    if not location.startswith("/"):
        location = "/" + location
    # The mode is enforced by SQLite itself, so no SQL text can get around it.
    uri = f"file://{quote(location)}?mode={'rw' if write else 'ro'}"
    conn = sqlite3.connect(uri, uri=True, timeout=5, isolation_level=None)
    conn.text_factory = lambda raw: raw.decode("utf-8", "replace")
    if not write:
        # VACUUM INTO can create files even on a read-only connection. It goes
        # through ATTACH internally, so refusing ATTACH closes that gap.
        conn.set_authorizer(
            lambda action, *_: sqlite3.SQLITE_DENY
            if action == sqlite3.SQLITE_ATTACH
            else sqlite3.SQLITE_OK
        )
    return conn


def split_statements(sql):
    """Return [(start, end, text)], ignoring semicolons in strings, comments and triggers."""
    statements = []
    begin = 0

    def add(end):
        start = _FILLER.match(sql, begin, end).end()
        if start < end:
            statements.append((start, end, sql[start:end]))

    for found in re.finditer(";", sql):
        if sqlite3.complete_statement(sql[begin : found.end()]):
            add(found.end())
            begin = found.end()
    add(len(sql))
    return statements


def _stop_after(conn, seconds, cancelled):
    deadline = time.monotonic() + seconds
    conn.set_progress_handler(
        lambda: 1 if cancelled() or time.monotonic() > deadline else 0, 10_000
    )


def _explain(error, write, seconds, cancelled):
    text = str(error)
    if text == "interrupted":
        return "Cancelled." if cancelled() else f"Stopped: took longer than {seconds} seconds."
    if not write and ("readonly database" in text or "not authorized" in text or "authorization denied" in text):
        return f"{text}. The file is open read-only; turn on 'Allow changes' to do this."
    return text


def _cell(value):
    """Make a value safe for JSON without losing what it was."""
    if isinstance(value, bytes):
        return {"type": "blob", "size": len(value), "text": value[:256].hex()}
    if isinstance(value, int) and abs(value) > JS_SAFE_INT:
        return {"type": "number", "text": str(value)}
    if isinstance(value, float) and value in (float("inf"), float("-inf")):
        return {"type": "number", "text": str(value)}
    return value


def run(path, sql, write=False, cursor=None, cancelled=lambda: False):
    """Run statements in order, stopping at the first error.

    With `cursor` set, only the statement at that character position runs.
    """
    statements = split_statements(sql)
    if cursor is not None and statements:
        at_cursor = [s for s in statements if s[1] >= cursor]
        statements = at_cursor[:1] or statements[-1:]
    if not statements:
        raise ConsoleError("There is no SQL to run.")

    results = []
    with closing(connect(path, write)) as conn:
        _stop_after(conn, QUERY_SECONDS, cancelled)
        for start, _, text in statements:
            result = {"sql": text, "line": sql.count("\n", 0, start) + 1}
            results.append(result)
            began = time.perf_counter()
            changes_before = conn.total_changes
            try:
                cur = conn.execute(text)
                if cur.description:
                    rows = cur.fetchmany(MAX_ROWS + 1)
                    result["columns"] = [column[0] for column in cur.description]
                    result["rows"] = [[_cell(v) for v in row] for row in rows[:MAX_ROWS]]
                    result["truncated"] = len(rows) > MAX_ROWS
                cur.close()
                if conn.total_changes != changes_before:
                    result["changed"] = conn.execute("SELECT changes()").fetchone()[0]
            except (sqlite3.Error, sqlite3.Warning, ValueError) as error:
                result["error"] = _explain(error, write, QUERY_SECONDS, cancelled)
            result["ms"] = round((time.perf_counter() - began) * 1000, 1)
            if "error" in result:
                break
        if conn.in_transaction:
            conn.rollback()
            results[-1]["notice"] = "A transaction was left open, so its changes were undone. Add COMMIT to keep them."
    return results


def export_csv(path, sql):
    """Run one query, always read-only, and return every row as CSV."""
    never = lambda: False  # noqa: E731
    with closing(connect(path)) as conn:
        _stop_after(conn, EXPORT_SECONDS, never)
        try:
            cur = conn.execute(sql)
            if not cur.description:
                raise ConsoleError("Only queries that return rows can be exported.")
            out = io.StringIO(newline="")
            writer = csv.writer(out)
            writer.writerow([column[0] for column in cur.description])
            for row in cur:
                writer.writerow([v.hex() if isinstance(v, bytes) else v for v in row])
        except (sqlite3.Error, sqlite3.Warning, ValueError) as error:
            raise ConsoleError(_explain(error, False, EXPORT_SECONDS, never)) from error
    return out.getvalue()


def schema(path):
    with closing(connect(path)) as conn:
        try:
            objects = conn.execute(
                "SELECT name, type, sql FROM sqlite_master "
                "WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' "
                "ORDER BY type, name COLLATE NOCASE"
            ).fetchall()
            tables = []
            for name, kind, sql in objects:
                try:
                    info = conn.execute("SELECT name, type, pk FROM pragma_table_xinfo(?)", (name,))
                    columns = [{"name": c, "type": t, "pk": bool(pk)} for c, t, pk in info]
                except sqlite3.Error:
                    columns = []  # e.g. a view on a table that no longer exists
                tables.append({"name": name, "kind": kind, "sql": sql, "columns": columns})
        except sqlite3.Error as error:
            raise ConsoleError(str(error)) from error
    return tables
