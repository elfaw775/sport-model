"""Exercise backup and restore with disposable databases only."""
import os
import sqlite3
import subprocess
import sys
import unittest
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from backend import team
from scripts.backup_cases import backup


def run_cli(folder, destination, **env):
    clean = {k: v for k, v in os.environ.items() if not k.startswith("SPORT_MODEL_")}
    subprocess.run([sys.executable, Path(__file__).resolve().parents[1] / "backup_cases.py", destination],
                   env={**clean, "SPORT_MODEL_DATA_DIR": str(folder), **env},
                   capture_output=True, check=True, timeout=15)


class BackupTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.source = self.folder / "cases.sqlite3"
        self.destination = self.folder / "备份.sqlite3"

    def test_cli_copies_committed_wal_only_and_forgets_sessions(self):
        image = bytes(range(256)) * 5000
        with closing(sqlite3.connect(self.source)) as live:
            live.executescript("""
                PRAGMA journal_mode=WAL;
                PRAGMA wal_autocheckpoint=0;
                CREATE TABLE cases(number INTEGER PRIMARY KEY);
                CREATE TABLE case_images(case_number REFERENCES cases(number), original BLOB);
                CREATE TABLE sessions(token_hash TEXT PRIMARY KEY);
                INSERT INTO sessions VALUES ('login-session-digest');
                INSERT INTO cases VALUES (1);
            """)
            live.execute("INSERT INTO case_images VALUES(1, ?)", (image,))
            live.commit()
            live.execute("INSERT INTO cases VALUES(2)")
            run_cli(self.folder, self.destination)
            self.assertEqual(live.execute("SELECT COUNT(*) FROM sessions").fetchone(), (1,))
        self.source.unlink()
        self.assertEqual(list(self.folder.iterdir()), [self.destination])
        if os.name == "posix":
            self.assertEqual(self.destination.stat().st_mode & 0o777, 0o600)
        self.assertNotIn(b"login-session-digest", self.destination.read_bytes())
        with closing(sqlite3.connect(self.destination)) as restored:
            self.assertEqual(restored.execute("SELECT * FROM cases").fetchall(), [(1,)])
            self.assertEqual(restored.execute("SELECT original FROM case_images").fetchone(), (image,))
            self.assertEqual(restored.execute("SELECT * FROM sessions").fetchall(), [])
            self.assertEqual(restored.execute("PRAGMA journal_mode").fetchone(), ("delete",))

    def test_team_directory_takes_priority_and_preserves_member_hashes(self):
        with patch.dict(os.environ, SPORT_MODEL_TEAM_DIR=str(self.folder)):
            team.manage("add", "tester", display_name="测试成员", password="temporary-only")
            with closing(sqlite3.connect(team.database_path())) as live:
                live.executescript("""
                    CREATE TABLE cases(number INTEGER PRIMARY KEY);
                    CREATE TABLE case_images(original BLOB);
                    INSERT INTO sessions VALUES('private-login', 'tester', 9999999999);
                """)
        run_cli(self.folder / "unused", self.destination, SPORT_MODEL_TEAM_DIR=str(self.folder))
        with closing(sqlite3.connect(self.destination)) as restored:
            self.assertEqual(restored.execute("SELECT * FROM sessions").fetchall(), [])
            self.assertEqual(team.authenticate(restored, "tester", "temporary-only"), "测试成员")

    def test_no_missing_source_creation_or_partial_files(self):
        with self.assertRaises(FileNotFoundError):
            backup(self.source, self.destination)
        self.assertEqual(list(self.folder.iterdir()), [])
        self.source.write_bytes(b"invalid database")
        with self.assertRaises(sqlite3.Error):
            backup(self.source, self.destination)
        self.assertEqual(list(self.folder.iterdir()), [self.source])

    def test_rejects_existing_target_or_stale_journal(self):
        self.source.touch()
        for suffix in ("", "-wal", "-shm", "-journal"):
            existing = Path(str(self.destination) + suffix)
            existing.write_bytes(b"keep")
            with self.assertRaises(FileExistsError):
                backup(self.source, self.destination)
            self.assertEqual(existing.read_bytes(), b"keep")
            existing.unlink()

    def test_orphaned_image_is_not_published(self):
        with closing(sqlite3.connect(self.source)) as live:
            live.executescript("""
                PRAGMA foreign_keys=OFF;
                CREATE TABLE cases(number INTEGER PRIMARY KEY);
                CREATE TABLE case_images(case_number REFERENCES cases(number), original BLOB);
                CREATE TABLE sessions(token_hash TEXT PRIMARY KEY);
                INSERT INTO case_images VALUES(7, X'0123');
            """)
        with self.assertRaisesRegex(ValueError, "references"):
            backup(self.source, self.destination)
        self.assertEqual(list(self.folder.iterdir()), [self.source])


if __name__ == "__main__":
    unittest.main()
