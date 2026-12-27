"""SQL console for SQLite files. Start with:  python app.py [file.db]"""

import argparse
import secrets
import socket
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path
from typing import Optional
from urllib.parse import quote

import uvicorn
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.middleware.trustedhost import TrustedHostMiddleware

import database

STATIC = Path(__file__).parent / "static"
PORT = 8765

# This server can read and change any SQLite file you can, so other websites
# open in the browser must not reach it: they cannot read this token, and the
# host check stops a site from pointing its own domain name at this computer.
TOKEN = secrets.token_urlsafe(32)

FROZEN = getattr(sys, "frozen", False)  # True inside the built .exe


def show_file_window():
    """Runs in a process of its own, because Tk only works on a main thread."""
    import tkinter
    from tkinter import filedialog

    root = tkinter.Tk()
    root.withdraw()
    root.attributes("-topmost", True)
    sys.stdout.reconfigure(encoding="utf-8")
    print(filedialog.askopenfilename(title="Open a SQLite file", filetypes=[
        ("SQLite files", "*.db *.sqlite *.sqlite3 *.db3"), ("All files", "*.*"),
    ]), end="")


def require_token(x_console_token: str = Header("")):
    if not secrets.compare_digest(x_console_token.encode(), TOKEN.encode()):
        raise HTTPException(403, "The console was restarted. Reload this page.")


app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
app.mount("/static", StaticFiles(directory=STATIC), name="static")
api = [Depends(require_token)]
running = {}


class FileRequest(BaseModel):
    path: str


class RunRequest(FileRequest):
    sql: str
    run_id: str
    write: bool = False
    cursor: Optional[int] = None


class ExportRequest(FileRequest):
    sql: str


@app.exception_handler(database.ConsoleError)
def show_error(request: Request, error: database.ConsoleError):
    return JSONResponse({"detail": str(error)}, status_code=400)


@app.get("/")
def page():
    html = (STATIC / "index.html").read_text(encoding="utf-8")
    return HTMLResponse(html.replace("__TOKEN__", TOKEN), headers={
        "Cache-Control": "no-store",
        "X-Frame-Options": "DENY",
    })


@app.post("/api/pick", dependencies=api)
def pick():
    # The .exe has no Python to call, so it starts itself again.
    this = [sys.executable] if FROZEN else [sys.executable, __file__]
    done = subprocess.run([*this, "--pick-file"], capture_output=True, encoding="utf-8")
    if done.returncode:
        raise database.ConsoleError("The file window could not open. Paste the file path instead.")
    return {"path": done.stdout}


@app.post("/api/schema", dependencies=api)
def read_schema(body: FileRequest):
    file = database.check_file(body.path)
    return {"path": str(file), "name": file.name, "tables": database.schema(str(file))}


@app.post("/api/run", dependencies=api)
def run(body: RunRequest):
    stop = running[body.run_id] = threading.Event()
    try:
        return {"results": database.run(body.path, body.sql, body.write, body.cursor, stop.is_set)}
    finally:
        running.pop(body.run_id, None)


@app.post("/api/cancel/{run_id}", dependencies=api)
def cancel(run_id: str):
    stop = running.get(run_id)
    if stop:
        stop.set()
    return {"cancelled": bool(stop)}


@app.post("/api/export", dependencies=api)
def export(body: ExportRequest):
    # The BOM makes Excel read accents and currency signs correctly.
    return Response(database.export_csv(body.path, body.sql).encode("utf-8-sig"), media_type="text/csv")


def free_port():
    for port in (PORT, 0):
        with socket.socket() as probe:
            try:
                probe.bind(("127.0.0.1", port))
                return probe.getsockname()[1]
            except OSError:
                continue
    raise SystemExit("No free port found.")


def main():
    parser = argparse.ArgumentParser(description="SQL console for SQLite files")
    parser.add_argument("file", nargs="?", help="SQLite file to open")
    parser.add_argument("--no-browser", action="store_true", help="do not open the browser")
    parser.add_argument("--pick-file", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.pick_file:
        return show_file_window()

    url = f"http://127.0.0.1:{free_port()}/"
    port = int(url.rsplit(":", 1)[1].strip("/"))
    if args.file:
        try:
            url += "#" + quote(str(database.check_file(args.file)))
        except database.ConsoleError as error:
            if FROZEN:  # its window would close before the message could be read
                input(f"{error}\nPress Enter to close.")
            raise SystemExit(str(error))
    print(f"SQL console: {url}\nClose this window or press Ctrl+C to stop.")
    if not args.no_browser:
        threading.Timer(1, webbrowser.open, [url]).start()
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")


if __name__ == "__main__":
    main()
