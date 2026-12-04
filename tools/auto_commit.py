"""
auto_commit.py
--------------
Watches data/ for changes and auto-commits to git.

Monitored paths:
  - data/materials.json
  - data/catalogue.json   (if present)
  - data/catalogue-images/

Usage:
    pip install watchdog
    python tools/auto_commit.py

Run from the repo root or any subfolder — the script resolves the repo root
automatically via `git rev-parse --show-toplevel`.
"""

import subprocess
import sys
import time
from pathlib import Path

try:
    from watchdog.events import FileSystemEventHandler
    from watchdog.observers import Observer
except ImportError:
    print("watchdog not installed. Run:  pip install watchdog")
    sys.exit(1)


def repo_root() -> Path:
    result = subprocess.run(
        ["git", "rev-parse", "--show-toplevel"],
        capture_output=True, text=True
    )
    if result.returncode != 0:
        raise RuntimeError("Not inside a git repository.")
    return Path(result.stdout.strip())


ROOT = repo_root()
WATCH_DIR = ROOT / "data"

DEBOUNCE_SECONDS = 3  # wait this long after the last change before committing


def git(*args) -> subprocess.CompletedProcess:
    return subprocess.run(["git", "-C", str(ROOT), *args],
                          capture_output=True, text=True)


def has_changes() -> bool:
    result = git("status", "--porcelain", "data/")
    return bool(result.stdout.strip())


def commit_data():
    if not has_changes():
        return
    git("add", "data/")
    msg_result = git("status", "--porcelain", "data/")
    changed = [line.strip() for line in msg_result.stdout.splitlines() if line.strip()]
    summary = ", ".join(changed[:3])
    if len(changed) > 3:
        summary += f" (+{len(changed) - 3} more)"
    commit_msg = f"auto: {summary}"
    result = git("commit", "-m", commit_msg)
    if result.returncode == 0:
        print(f"[auto-commit] {commit_msg}")
    else:
        print(f"[auto-commit] git commit failed: {result.stderr.strip()}")


class DataHandler(FileSystemEventHandler):
    def __init__(self):
        self._pending = False
        self._last_event = 0.0

    def on_any_event(self, event):
        if event.is_directory:
            return
        self._last_event = time.monotonic()
        self._pending = True

    def flush_if_due(self):
        if self._pending and (time.monotonic() - self._last_event) >= DEBOUNCE_SECONDS:
            self._pending = False
            commit_data()


def main():
    WATCH_DIR.mkdir(parents=True, exist_ok=True)
    handler = DataHandler()
    observer = Observer()
    observer.schedule(handler, str(WATCH_DIR), recursive=True)
    observer.start()
    print(f"Watching {WATCH_DIR}  (Ctrl+C to stop)")
    try:
        while True:
            handler.flush_if_due()
            time.sleep(0.5)
    except KeyboardInterrupt:
        observer.stop()
    observer.join()
    print("Stopped.")


if __name__ == "__main__":
    main()
