/* Runs SQL on a copy of a SQLite file held in memory. The browser's twin of
   database.py: keep what they answer the same. */

const MAX_ROWS = 1000;
const QUERY_SECONDS = 60;
const EXPORT_SECONDS = 300;
const MAX_BYTES = 1024 ** 3;

// Whitespace, comments and stray semicolons before the real start of a statement.
const FILLER = /(?:\s|;|--[^\n]*(?:\n|$)|\/\*[^]*?(?:\*\/|$))*/y;

export function createEngine(sqlite3, isCancelled = () => false) {
  const { capi, wasm } = sqlite3;
  let db = null;
  let deadline = 0;

  function open(bytes) {
    const header = new TextDecoder("latin1").decode(bytes.subarray(0, 16));
    // A zero-byte file is a valid, empty SQLite database.
    if (bytes.length && header !== "SQLite format 3\0") throw new Error("This is not a SQLite database (or it is encrypted).");
    if (bytes.length > MAX_BYTES) throw new Error("This file is larger than 1 GB, which is too big for the browser.");
    const usesWal = bytes[18] === 2 || bytes[19] === 2;
    const next = new sqlite3.oo1.DB(":memory:");
    try {
      if (bytes.length) {
        const pointer = wasm.allocFromTypedArray(bytes);
        // Write-ahead logging needs a second file, which memory doesn't have.
        if (usesWal) wasm.heap8u().set([1, 1], pointer + 18);
        const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE;
        next.checkRc(capi.sqlite3_deserialize(next.pointer, "main", pointer, bytes.length, bytes.length, flags));
        next.selectValue("SELECT count(*) FROM sqlite_master");
      }
    } catch (error) {
      next.close();
      throw new Error(`This file could not be opened: ${error.message}`);
    }
    db?.close();
    db = next;
    capi.sqlite3_progress_handler(db.pointer, 10000, () => (isCancelled() || Date.now() > deadline ? 1 : 0), 0);
    return { usesWal };
  }

  function needDb() {
    if (!db) throw new Error("Open a SQLite file first.");
  }

  function split(sql) {
    const statements = [];
    let begin = 0;
    const add = (end) => {
      FILLER.lastIndex = begin;
      FILLER.test(sql);
      const start = Math.min(FILLER.lastIndex, end);
      if (start < end) statements.push({ start, end, text: sql.slice(start, end) });
    };
    for (let at = sql.indexOf(";"); at >= 0; at = sql.indexOf(";", at + 1)) {
      if (capi.sqlite3_complete(sql.slice(begin, at + 1))) {
        add(at + 1);
        begin = at + 1;
      }
    }
    add(sql.length);
    return statements;
  }

  function cell(stmt, i) {
    switch (capi.sqlite3_column_type(stmt, i)) {
      case capi.SQLITE_NULL: return null;
      case capi.SQLITE_INTEGER: {
        const value = capi.sqlite3_column_int64(stmt, i);
        const number = Number(value);
        return Number.isSafeInteger(number) ? number : { type: "number", text: String(value) };
      }
      case capi.SQLITE_FLOAT: {
        const value = capi.sqlite3_column_double(stmt, i);
        return Number.isFinite(value) ? value : { type: "number", text: value > 0 ? "inf" : "-inf" };
      }
      case capi.SQLITE_BLOB: {
        const size = capi.sqlite3_column_bytes(stmt, i);
        return { type: "blob", size, text: hex(stmt, i, Math.min(size, 256)) };
      }
      default: return capi.sqlite3_column_text(stmt, i);
    }
  }

  function hex(stmt, i, size) {
    const start = Number(capi.sqlite3_column_blob(stmt, i));
    return Array.from(wasm.heap8u().subarray(start, start + size), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  function prepare(text, write) {
    db.exec(`PRAGMA query_only = ${write ? "OFF" : "ON"}`);
    const stmt = db.prepare(text);
    if (!write && !capi.sqlite3_stmt_readonly(stmt.pointer)) {
      stmt.finalize();
      throw new Error("The file is open read-only; turn on 'Allow changes' to do this.");
    }
    return stmt;
  }

  function explain(error, seconds) {
    if (error.resultCode === capi.SQLITE_INTERRUPT) {
      return isCancelled() ? "Cancelled." : `Stopped: took longer than ${seconds} seconds.`;
    }
    return error.resultCode ? error.message.replace(/^SQLITE_\w+: sqlite3 result code \d+: /, "") : error.message;
  }

  function run({ sql, write = false, cursor = null, seconds = QUERY_SECONDS }) {
    needDb();
    let statements = split(sql);
    if (cursor !== null && statements.length) {
      statements = [statements.find((statement) => statement.end >= cursor) ?? statements.at(-1)];
    }
    if (!statements.length) throw new Error("There is no SQL to run.");
    const results = [];
    let changed = false;
    deadline = Date.now() + seconds * 1000;
    for (const { start, text } of statements) {
      const result = { sql: text, line: sql.slice(0, start).split("\n").length };
      results.push(result);
      const began = performance.now();
      const before = capi.sqlite3_total_changes(db.pointer);
      let stmt = null;
      try {
        stmt = prepare(text, write);
        changed ||= !capi.sqlite3_stmt_readonly(stmt.pointer);
        if (stmt.columnCount) {
          const rows = [];
          while (rows.length <= MAX_ROWS && stmt.step()) {
            rows.push(Array.from({ length: stmt.columnCount }, (_, i) => cell(stmt.pointer, i)));
          }
          result.columns = stmt.getColumnNames();
          result.truncated = rows.length > MAX_ROWS;
          result.rows = rows.slice(0, MAX_ROWS);
        } else stmt.step();
        if (capi.sqlite3_total_changes(db.pointer) !== before) result.changed = capi.sqlite3_changes(db.pointer);
      } catch (error) {
        result.error = explain(error, seconds);
      } finally {
        stmt?.finalize();
      }
      result.ms = Math.round((performance.now() - began) * 10) / 10;
      if (result.error) break;
    }
    if (!capi.sqlite3_get_autocommit(db.pointer)) {
      deadline = Infinity;
      db.exec("ROLLBACK");
      results.at(-1).notice = "A transaction was left open, so its changes were undone. Add COMMIT to keep them.";
    }
    return { results, changed };
  }

  function exportCsv(sql) {
    needDb();
    deadline = Date.now() + EXPORT_SECONDS * 1000;
    const quote = (value) => /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
    let stmt = null;
    try {
      stmt = prepare(sql, false);
      if (!stmt.columnCount) throw new Error("Only queries that return rows can be exported.");
      const lines = [stmt.getColumnNames().map(quote).join(",")];
      while (stmt.step()) {
        lines.push(Array.from({ length: stmt.columnCount }, (_, i) => {
          const value = cell(stmt.pointer, i);
          if (value === null) return "";
          if (value.type === "blob") return hex(stmt.pointer, i, value.size);
          return quote(typeof value === "object" ? value.text : String(value));
        }).join(","));
      }
      // The BOM makes Excel read accents and currency signs correctly.
      return `\ufeff${lines.join("\r\n")}\r\n`;
    } catch (error) {
      throw new Error(explain(error, EXPORT_SECONDS));
    } finally {
      stmt?.finalize();
    }
  }

  function schema() {
    needDb();
    deadline = Date.now() + QUERY_SECONDS * 1000;
    return db.selectArrays(
      "SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view') " +
      "AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name COLLATE NOCASE",
    ).map(([name, kind, sql]) => {
      let columns = [];
      try {
        columns = db.selectArrays("SELECT name, type, pk FROM pragma_table_xinfo(?)", [name])
          .map(([column, type, pk]) => ({ name: column, type, pk: Boolean(pk) }));
      } catch { /* e.g. a view on a table that no longer exists */ }
      return { name, kind, sql, columns };
    });
  }

  function save() {
    needDb();
    return capi.sqlite3_js_db_export(db);
  }

  return { open, run, exportCsv, schema, save, split };
}
