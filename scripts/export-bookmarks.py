"""Export only the Bookmarks v1 store. OpenCode and its databases stay unchanged."""
import argparse
import json
import os
import sqlite3
import sys
from pathlib import Path


def legacy_database():
    if sys.platform == "darwin":
        base = Path.home() / "Library/Application Support"
    elif os.name == "nt":
        base = Path(os.environ["APPDATA"])
    else:
        base = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config"))
    return base / "ai.opencode.desktop/drafts.sqlite"


def export(database, target):
    uri = database.resolve(strict=True).as_uri() + "?mode=ro"
    # Electron can leave WAL-mode databases without sidecars. Keep the export read-only.
    if not any(Path(str(database) + s).exists() for s in ("-wal", "-journal")):
        uri += "&immutable=1"
    connection = sqlite3.connect(uri, uri=True)
    try:
        row = connection.execute(
            "SELECT value FROM state WHERE name = ? AND key = ?",
            ("opencode.global.dat", "plugin.opencode-response-bookmarks.bookmarks"),
        ).fetchone()
    finally:
        connection.close()
    if not row:
        raise SystemExit("No v1 bookmark store found.")
    items = json.loads(row[0])["items"]
    if not isinstance(items, list):
        raise SystemExit("Invalid v1 bookmark store.")
    payload = {"format": "opencode-response-bookmarks", "version": 1, "items": items}
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with os.fdopen(os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), "w", encoding="utf-8") as file:
        json.dump(payload, file, ensure_ascii=False, separators=(",", ":"))
    if json.loads(target.read_text(encoding="utf-8")) != payload:
        raise SystemExit("Backup verification failed.")
    print(f"Verified {len(items)} bookmarks, {len({x['sessionID'] for x in items})} sessions.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", type=Path)
    parser.add_argument("--database", type=Path, default=legacy_database())
    args = parser.parse_args()
    export(args.database, args.target)
