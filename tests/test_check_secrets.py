import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).parents[1] / "scripts" / "check_secrets.py"


@pytest.mark.parametrize("name, text, caught", [
    ("notes.txt", "nothing to see", False),
    ("money.db", "", True),
    ("notes.txt", "AIza" + "x" * 35, True),
    ("notes.txt", "ghp_" + "x" * 36, True),
    ("notes.txt", "my private word", True),
])
def test_finds_secrets_in_a_change(tmp_path, monkeypatch, name, text, caught):
    def git(*args):
        subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", *args], cwd=tmp_path, check=True)

    monkeypatch.setenv("PRIVATE_PATTERNS", "private w.rd\n")
    git("init", "-q")
    git("commit", "-q", "--allow-empty", "-m", "start")
    (tmp_path / name).write_text(text)
    git("add", "-f", ".")
    git("commit", "-q", "-m", "change")
    done = subprocess.run([sys.executable, str(SCRIPT), "HEAD~1"], cwd=tmp_path, capture_output=True, text=True)
    assert done.returncode == int(caught), done.stdout + done.stderr
    assert "private word" not in done.stdout
