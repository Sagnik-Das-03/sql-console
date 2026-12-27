import sqlite3
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parents[1]))
import app as web  # noqa: E402
import database  # noqa: E402


@pytest.fixture
def db(tmp_path):
    # The odd name checks that special characters survive the trip into a URI.
    path = tmp_path / "my #1 50% data?.db".replace("?", "")
    conn = sqlite3.connect(path)
    conn.executescript(
        "CREATE TABLE t(id INTEGER PRIMARY KEY, v); INSERT INTO t(v) VALUES ('a'), ('b'), (NULL);"
    )
    conn.close()
    return str(path)


def values(path, sql="SELECT v FROM t ORDER BY id"):
    return [row[0] for row in database.run(path, sql)[0]["rows"]]


def test_split_ignores_semicolons_that_do_not_end_a_statement():
    trigger = "CREATE TRIGGER x AFTER INSERT ON t BEGIN DELETE FROM t; SELECT 1; END;"
    sql = f"-- note; here\nSELECT ';'; ;\n{trigger}\n/* tail; */ SELECT 2 -- end;"
    assert [s[2] for s in database.split_statements(sql)] == ["SELECT ';';", trigger, "SELECT 2 -- end;"]
    assert database.split_statements(" -- only a comment;\n") == []


@pytest.mark.parametrize("cursor, expected", [(0, 1), (9, 1), (12, 2), (999, 3)])
def test_runs_only_the_statement_at_the_cursor(db, cursor, expected):
    results = database.run(db, "SELECT 1;\nSELECT 2;\nSELECT 3;\n", cursor=cursor)
    assert [r["rows"] for r in results] == [[[expected]]]


@pytest.mark.parametrize("sql", [
    "DELETE FROM t",
    "DROP TABLE t",
    "PRAGMA query_only=OFF; DELETE FROM t",
    "PRAGMA user_version=5",
    "WITH x AS (SELECT 1) DELETE FROM t",
    "ATTACH 'OTHER' AS o",
    "VACUUM INTO 'OTHER'",
])
def test_read_only_cannot_change_or_create_files(db, tmp_path, sql):
    before = Path(db).read_bytes()
    other = tmp_path / "other.db"
    results = database.run(db, sql.replace("OTHER", str(other)))
    assert "Allow changes" in results[-1]["error"]
    assert Path(db).read_bytes() == before
    assert not other.exists()


def test_write_reports_changes_and_stops_at_first_error(db):
    results = database.run(db, "UPDATE t SET v='z' WHERE id<3;\nSELEC 1;\nDELETE FROM t;", write=True)
    assert results[0]["changed"] == 2
    assert results[1]["line"] == 2 and "syntax error" in results[1]["error"]
    assert len(results) == 2
    assert values(db) == ["z", "z", None]


def test_open_transaction_is_undone_and_reported(db):
    results = database.run(db, "BEGIN; DELETE FROM t;", write=True)
    assert "COMMIT" in results[-1]["notice"]
    assert len(values(db)) == 3
    database.run(db, "BEGIN; DELETE FROM t; COMMIT;", write=True)
    assert values(db) == []


def test_values_survive_json(db):
    row = database.run(db, "SELECT 9007199254740993, x'00ff', 9e999, NULL, 1.5, CAST(x'ff' AS TEXT)")[0]["rows"][0]
    assert row[0]["text"] == "9007199254740993"
    assert row[1] == {"type": "blob", "size": 2, "text": "00ff"}
    assert row[2]["text"] == "inf"
    assert row[3:] == [None, 1.5, "\ufffd"]


ENDLESS = "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n) SELECT "


def test_large_results_are_capped_but_exported_in_full(db):
    result = database.run(db, ENDLESS + "i FROM n")[0]
    assert len(result["rows"]) == database.MAX_ROWS and result["truncated"]
    assert len(database.export_csv(db, ENDLESS + "i FROM n LIMIT 1500").splitlines()) == 1501


def test_runaway_query_can_be_cancelled_and_times_out(db, monkeypatch):
    assert database.run(db, ENDLESS + "count(*) FROM n", cancelled=lambda: True)[0]["error"] == "Cancelled."
    monkeypatch.setattr(database, "QUERY_SECONDS", 0.1)
    assert "longer than" in database.run(db, ENDLESS + "count(*) FROM n")[0]["error"]


def test_export_never_writes(db):
    with pytest.raises(database.ConsoleError):
        database.export_csv(db, "DELETE FROM t RETURNING *")
    assert len(values(db)) == 3


def test_rejects_missing_and_non_sqlite_files(tmp_path):
    text = tmp_path / "notes.db"
    text.write_text("this is certainly not a database")
    for path in ("", str(tmp_path / "missing.db"), str(text)):
        with pytest.raises(database.ConsoleError):
            database.schema(path)
    assert not (tmp_path / "missing.db").exists()


def test_schema_survives_a_broken_view(db):
    database.run(db, "CREATE VIEW w AS SELECT * FROM gone", write=True)
    tables = {t["name"]: t for t in database.schema(db)}
    assert [c["name"] for c in tables["t"]["columns"]] == ["id", "v"]
    assert tables["w"]["columns"] == []


def test_api_needs_token_and_local_host(db):
    body = {"path": db, "sql": "SELECT 1", "run_id": "r"}
    good = {"X-Console-Token": web.TOKEN}
    local = TestClient(web.app, base_url="http://127.0.0.1")
    assert local.post("/api/run", json=body, headers=good).json()["results"][0]["rows"] == [[1]]
    for route in web.app.routes:
        if getattr(route, "path", "").startswith("/api/"):
            assert local.post(route.path, json=body).status_code == 403, route.path
    assert TestClient(web.app, base_url="http://evil.example").get("/").status_code == 400
