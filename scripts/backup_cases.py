"""Create a private, standalone SQLite snapshot of the running workbench."""
import argparse
import os
import sqlite3
import sys
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]


def default_source() -> Path:
    if "SPORT_MODEL_TEAM_DIR" in os.environ:
        sys.path.insert(0, str(ROOT))
        from backend.team import database_path
        return database_path()
    return Path(os.environ.get("SPORT_MODEL_DATA_DIR", ROOT / "var")) / "cases.sqlite3"


def backup(source: Path, destination: Path) -> None:
    # Stale journals next to a new file could be replayed during restore.
    for suffix in ("", "-wal", "-shm", "-journal"):
        if os.path.lexists(str(destination) + suffix):
            raise FileExistsError(f"Refusing to overwrite {destination}{suffix}")
    uri = source.resolve(strict=True).as_uri() + "?mode=ro"
    with TemporaryDirectory(dir=destination.parent) as folder:
        snapshot = Path(folder) / "cases.sqlite3"
        snapshot.touch(mode=0o600)
        with closing(sqlite3.connect(snapshot)) as target:
            with closing(sqlite3.connect(uri, uri=True)) as live:
                live.backup(target, pages=256)
            # Keep the result portable even when the live database uses WAL.
            target.execute("PRAGMA journal_mode=DELETE")
            target.execute("PRAGMA secure_delete=ON")
            target.execute("SELECT number FROM cases LIMIT 0")
            target.execute("SELECT original FROM case_images LIMIT 0")
            target.execute("DELETE FROM sessions")
            target.commit()
            if target.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                raise ValueError("SQLite integrity check failed")
            if target.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("Broken case references in snapshot")
        # Publish only the finished database. Atomic link also rejects a racing writer.
        os.link(snapshot, destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, help="Override the configured workbench database")
    parser.add_argument("destination", type=Path, help="New filename in an existing private directory")
    args = parser.parse_args()
    try:
        backup(args.source or default_source(), args.destination)
    except (OSError, sqlite3.Error, ValueError) as exc:
        parser.exit(1, f"Backup failed: {exc}\n")
    print(f"Verified backup without login sessions: {args.destination}")


if __name__ == "__main__":
    main()
