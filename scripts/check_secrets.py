"""Fails if a change adds a key, a database or private data. GitHub runs it on
every pull request and merge (.github/workflows/tests.yml).

Usage: python check_secrets.py <base> [<head>]   (git revisions; head defaults to HEAD)
Set PRIVATE_PATTERNS (a GitHub secret) to also look for your own private words,
one regular expression per line. Standard library only."""
import os
import re
import subprocess
import sys

FILES = re.compile(
    r"(^|/)(\.env|CLAUDE\.local\.md)$|\.(db3?|sqlite3?|p12|pfx|pem|jks|keystore)$", re.IGNORECASE)
TEXT = [
    ("a private key", re.compile(r"-----BEGIN (?:RSA |EC |ENCRYPTED |OPENSSH )?PRIVATE KEY-----(?:\\n|\s)*[A-Za-z0-9+/]{40}")),
    ("a Google API key", re.compile(r"AIza[0-9A-Za-z_\-]{35}")),
    ("a GitHub token", re.compile(r"gh[pousr]_[0-9A-Za-z]{36}|github_pat_[0-9A-Za-z_]{60}")),
]


def _git(*args):
    return subprocess.run(["git", *args], check=True, capture_output=True, encoding="utf-8", errors="replace").stdout


def problems(base, head="HEAD"):
    private = [line.strip() for line in os.environ.get("PRIVATE_PATTERNS", "").splitlines() if line.strip()]
    checks = TEXT + [("private data (PRIVATE_PATTERNS)", re.compile(pattern)) for pattern in private]
    found = set()
    for path in _git("diff", "--name-only", "--diff-filter=AR", f"{base}...{head}").splitlines():
        if FILES.search(path):
            found.add(f"{path}: a key or private data file")
    path = ""
    for line in _git("diff", "--no-color", f"{base}...{head}").splitlines():
        if line.startswith("+++ "):
            path = line[6:]
        elif line.startswith("+"):
            for what, pattern in checks:
                if pattern.search(line):
                    found.add(f"{path}: {what}")  # never the line itself: the log may be public
    return sorted(found)


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return 2
    found = problems(*sys.argv[1:3])
    for problem in found:
        print(f"::error::{problem}")
    if not found:
        print("No keys or private data in this change.")
    return 1 if found else 0


if __name__ == "__main__":
    sys.exit(main())
