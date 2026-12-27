# SQL console

Write and run SQL on SQLite files, in your browser. It runs only on your computer, works offline, and opens
files read-only until you say otherwise.

![A query joining two tables, with its results below and the tables on the left](docs/console.png)

## Get started

**With the exe (Windows, no Python needed)**

1. Download `SQL.Console.exe` from the [latest release](https://github.com/Sagnik-Das-03/sql-console/releases/latest).
2. Double-click it, or drop a SQLite file onto it. The console opens in your browser.
3. Close the small black window when you are done. That stops the console.

The exe is not signed, so Windows may show an "unknown publisher" warning the first time.

**From the source (needs Python 3.13 or newer)**

    git clone https://github.com/Sagnik-Das-03/sql-console.git
    cd sql-console
    run.bat

The first start takes a little longer, because it installs what it needs into `.venv`. To open a file straight
away, use `run.bat path\to\file.db` or drop the file onto `run.bat`.

**As a Chrome or Edge extension (any computer)**

1. Run `python scripts/build_extension.py`. It makes the folder `dist/extension`.
2. Open `chrome://extensions` (or `edge://extensions`) and turn on **Developer mode**.
3. Click **Load unpacked** and choose that folder. The console opens from its toolbar button.

SQLite runs inside the browser there, so nothing else needs to be installed or running, and your files never
leave your computer. It differs from the exe in a few ways:

- It works on a copy of the file in memory. **Allow changes** edits that copy, and **Save a copy** downloads it.
  Your own file is never changed.
- If another program has the file open, its newest changes may be missing. The page tells you when that is possible.
- Files can be up to 1 GB, and very large ones are better opened with the exe.

## Your first query

1. Click **Browse…** and pick a SQLite file, or paste its path and click **Open**.
2. The tables appear on the left. Click one to see its columns, or **View** to see its first 100 rows.
3. Type a query and press **Ctrl+Enter**.

| To do this | Do that |
| --- | --- |
| Run the selected text, or the statement at the cursor | Ctrl+Enter |
| Run everything, stopping at the first error | Ctrl+Shift+Enter |
| Complete a table or column name | Ctrl+Space |
| Insert a column name into the query | Click the column on the left |
| Rename a query tab | Double-click it |
| Sort the results | Click a column heading |
| See the full value of a cell | Click the cell |
| Bring back an earlier query | Open **History** and click it |

Query tabs and history are kept between visits.

## Charts and CSV

Click **Chart** above a result to see it as bars or a line, and choose which columns to use. Point at the line to read a value. It needs at least
two rows, two columns and one column of numbers.

![Daily sales as a line chart](docs/chart.png)

The page shows the first 1,000 rows of a result. **Export CSV** runs the query again and saves every row.

## Changing data

Files open read-only, and SQLite itself enforces it, so a stray `DELETE` does nothing:

![A DELETE refused because the file is open read-only, shown in dark mode](docs/read-only.png)

To use INSERT, UPDATE, DELETE, CREATE or ATTACH, tick **Allow changes**. Then:

- **Changes are saved at once and cannot be undone.** Copy important files first.
- To make several changes together, write `BEGIN; ... COMMIT;`. Without the COMMIT they are undone.
- The tick is cleared when you open another file or reload the page.

## If something goes wrong

| Message | What to do |
| --- | --- |
| "is not a SQLite database (or it is encrypted)" | The file is another kind, or has a password. This console can't open it. |
| "database is locked" | Another program is changing the file. Close it, or try again in a moment. |
| "took longer than 60 seconds" | The query was stopped. Add a `WHERE` or a `LIMIT`. |
| "The console is not running" | Its window was closed. Start it again, then reload the page. |

## For developers

The server is [app.py](app.py), everything about SQLite is in [database.py](database.py), and the page is in
[static](static/). Only this computer can reach the server, and other websites open in your browser can't use it.

Run the tests:

    pip install -r requirements-dev.txt
    python -m pytest
    node --test tests/engine.test.mjs

Build the exe with `build.bat`. It makes `dist\SQL Console.exe`.

The [extension](extension/) uses the same page. Only [server.js](static/server.js) is swapped for
[backend.js](extension/backend.js), and [engine.js](extension/engine.js) does the work of `database.py`: a change
in one belongs in the other too.

SQLite for the browser is the official [sqlite-wasm](https://sqlite.org/wasm/) package
([license](extension/sqlite/LICENSE.md)). The editor is [CodeMirror 5](https://codemirror.net/5/), included under its
[MIT license](static/vendor/CODEMIRROR-LICENSE).

## License

[MIT](LICENSE)
