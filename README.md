# SQL console

Write and run SQL on SQLite files, in your browser. It runs only on your computer and works offline.

## Start

Double-click `run.bat`, or drop a SQLite file onto it. The first start takes a little longer because it
installs what it needs into `.venv`. From a terminal: `run.bat path\to\file.db`.

## Use

- **Ctrl+Enter** runs the selected text, or the statement the cursor is in.
- **Ctrl+Shift+Enter** runs everything. It stops at the first error and marks the line.
- **Ctrl+Space** completes table and column names.
- Double-click a query tab to rename it. Tabs are kept between visits.
- Click a column heading to sort, or a cell to see its full value.
- **Export CSV** runs the query again and saves every row, not only the 1,000 shown.

## Safety

Files open read-only, and SQLite itself enforces it. Tick **Allow changes** to use INSERT, UPDATE, DELETE,
CREATE or ATTACH. Changes are saved at once and cannot be undone, so copy important files first, or use
`BEGIN; ... COMMIT;`. Anything left without a COMMIT is undone. The tick is cleared when you open another
file or reload the page.

Queries stop after 60 seconds. The page is only reachable from this computer.

## Tests

    pip install pytest httpx
    python -m pytest
