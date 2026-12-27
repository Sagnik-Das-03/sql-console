// The extension's engine must answer like database.py. Run with: node --test tests/engine.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { t as init } from "../extension/sqlite/sqlite3.mjs";
import { createEngine } from "../extension/engine.js";

const wasm = readFileSync(new URL("../extension/sqlite/sqlite3.wasm", import.meta.url));
const sqlite3 = await init({ instantiateWasm: (imports, done) => {
  WebAssembly.instantiate(wasm, imports).then(({ instance, module }) => done(instance, module));
  return {};
} });
const ENDLESS = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT ";
let cancelled = false;

function sample() {
  cancelled = false;
  const engine = createEngine(sqlite3, () => cancelled);
  engine.open(new Uint8Array());
  engine.run({ write: true, sql: "CREATE TABLE t(id INTEGER PRIMARY KEY, v); INSERT INTO t(v) VALUES ('a'), ('b'), (NULL);" });
  return engine;
}
const values = (engine) => engine.run({ sql: "SELECT v FROM t ORDER BY id" }).results[0].rows.flat();

test("splits only where a statement ends", () => {
  const trigger = "CREATE TRIGGER x AFTER INSERT ON t BEGIN DELETE FROM t; SELECT 1; END;";
  const parts = sample().split(`-- note; here\nSELECT ';'; ;\n${trigger}\n/* tail; */ SELECT 2 -- end;`);
  assert.deepEqual(parts.map((part) => part.text), ["SELECT ';';", trigger, "SELECT 2 -- end;"]);
  assert.deepEqual(sample().split(" -- only a comment;\n"), []);
});

test("runs only the statement at the cursor", () => {
  for (const [cursor, expected] of [[0, 1], [9, 1], [12, 2], [999, 3]]) {
    const { results } = sample().run({ sql: "SELECT 1;\nSELECT 2;\nSELECT 3;\n", cursor });
    assert.deepEqual(results.map((r) => r.rows), [[[expected]]]);
  }
});

test("read-only refuses every change", () => {
  for (const sql of ["DELETE FROM t", "DROP TABLE t", "PRAGMA query_only=OFF; DELETE FROM t", "PRAGMA user_version=5",
    "WITH x AS (SELECT 1) DELETE FROM t", "DELETE FROM t RETURNING *"]) {
    const engine = sample();
    const { results, changed } = engine.run({ sql });
    assert.match(results.at(-1).error, /Allow changes/, sql);
    assert.equal(changed, false);
    assert.deepEqual(values(engine), ["a", "b", null]);
  }
});

test("reports changes and stops at the first error", () => {
  const engine = sample();
  const { results, changed } = engine.run({ write: true, sql: "UPDATE t SET v='z' WHERE id<3;\nSELEC 1;\nDELETE FROM t;" });
  assert.equal(results[0].changed, 2);
  assert.equal(results[1].line, 2);
  assert.equal(results[1].error, 'near "SELEC": syntax error');
  assert.equal(results.length, 2);
  assert.equal(changed, true);
  assert.deepEqual(values(engine), ["z", "z", null]);
});

test("an open transaction is undone and reported", () => {
  const engine = sample();
  assert.match(engine.run({ write: true, sql: "BEGIN; DELETE FROM t;" }).results.at(-1).notice, /COMMIT/);
  assert.equal(values(engine).length, 3);
  engine.run({ write: true, sql: "BEGIN; DELETE FROM t; COMMIT;" });
  assert.deepEqual(values(engine), []);
});

test("values keep what they were", () => {
  const [row] = sample().run({ sql: "SELECT 9007199254740993, x'00ff', 9e999, NULL, 1.5, 'é'" }).results[0].rows;
  assert.deepEqual(row, [{ type: "number", text: "9007199254740993" }, { type: "blob", size: 2, text: "00ff" },
    { type: "number", text: "inf" }, null, 1.5, "é"]);
});

test("caps what is shown but exports everything", () => {
  const engine = sample();
  const [result] = engine.run({ sql: `${ENDLESS} i FROM n` }).results;
  assert.equal(result.rows.length, 1000);
  assert.equal(result.truncated, true);
  assert.equal(engine.exportCsv(`${ENDLESS} i FROM n LIMIT 1500`).trimEnd().split("\r\n").length, 1501);
  assert.equal(engine.exportCsv(`SELECT 'a,"b"' AS x, NULL AS y, x'0a' AS z`), '\ufeffx,y,z\r\n"a,""b""",,0a\r\n');
  assert.throws(() => engine.exportCsv("DELETE FROM t RETURNING *"), /read-only/);
});

test("a runaway query can be cancelled and times out", () => {
  const engine = sample();
  const sql = `${ENDLESS} count(*) FROM n`;
  assert.match(engine.run({ sql, seconds: 0.1 }).results[0].error, /longer than/);
  cancelled = true;
  assert.equal(engine.run({ sql }).results[0].error, "Cancelled.");
});

test("a saved copy opens again, also one in WAL mode, and other files are refused", () => {
  const engine = sample();
  const copy = engine.save();
  engine.run({ write: true, sql: "DELETE FROM t" });
  assert.deepEqual(engine.open(copy), { usesWal: false });
  assert.deepEqual(values(engine), ["a", "b", null]);
  copy[18] = copy[19] = 2;
  assert.deepEqual(engine.open(copy), { usesWal: true });
  // A file that can't be opened leaves the current one in place.
  assert.throws(() => engine.open(new TextEncoder().encode("this is certainly not a database")), /not a SQLite/);
  assert.deepEqual(values(engine), ["a", "b", null]);
  engine.run({ write: true, sql: "INSERT INTO t(v) SELECT hex(randomblob(4000)) FROM t, t AS b, t AS c" });
  assert.equal(values(engine).length, 30);
});

test("the schema survives a broken view", () => {
  const engine = sample();
  engine.run({ write: true, sql: "CREATE VIEW w AS SELECT * FROM gone" });
  const [table, view] = engine.schema();
  assert.deepEqual(table.columns.map((c) => c.name), ["id", "v"]);
  assert.deepEqual([view.name, view.columns], ["w", []]);
});
