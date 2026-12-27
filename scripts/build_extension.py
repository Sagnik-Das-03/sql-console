"""Builds the browser extension: the page in static/ with extension/ as its engine.

Makes dist/extension (to load in Chrome or Edge) and dist/sql-console-extension.zip
(to share or upload to a store). Standard library only."""
import json
import shutil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "dist" / "extension"


def main():
    shutil.rmtree(OUT, ignore_errors=True)
    shutil.copytree(ROOT / "extension", OUT)
    shutil.copytree(ROOT / "static", OUT / "static", ignore=shutil.ignore_patterns("index.html", "server.js"))
    page = (ROOT / "static" / "index.html").read_text(encoding="utf-8")
    for old, new in (
        ('<meta name="console-token" content="__TOKEN__">\n', ""),
        ('<link rel="icon" href="data:,">', '<link rel="icon" href="icons/48.png">'),
        ('<link rel="stylesheet" href="/static/style.css">',
         '<link rel="stylesheet" href="/static/style.css">\n<link rel="stylesheet" href="/extension.css">'),
        ('<script src="/static/server.js"></script>', '<script src="/backend.js"></script>'),
    ):
        if page.count(old) != 1:
            raise SystemExit(f"static/index.html has changed: expected once: {old}")
        page = page.replace(old, new)
    (OUT / "index.html").write_bytes(page.encode())
    archive = shutil.make_archive(str(OUT.parent / "sql-console-extension"), "zip", OUT)
    version = json.loads((OUT / "manifest.json").read_text(encoding="utf-8"))["version"]
    print(f"Version {version}\nLoad this folder in the browser: {OUT}\nOr share: {archive}")


if __name__ == "__main__":
    main()
