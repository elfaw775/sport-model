"""SQLite-backed training results for the small /evaluation dashboard.

Every training run submits four headline numbers plus a model label:
screen_accuracy (0..1), box_accuracy (0..1), train_images and test_images.
The newest row is shown as the current model; older rows stay as history.
"""

from datetime import UTC, datetime

SCHEMA = """CREATE TABLE IF NOT EXISTS model_evals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    model TEXT NOT NULL,
    screen_accuracy REAL NOT NULL CHECK (screen_accuracy >= 0 AND screen_accuracy <= 1),
    box_accuracy REAL NOT NULL CHECK (box_accuracy >= 0 AND box_accuracy <= 1),
    train_images INTEGER NOT NULL CHECK (train_images >= 0),
    test_images INTEGER NOT NULL CHECK (test_images >= 0),
    note TEXT NOT NULL DEFAULT ''
)"""

FIELDS = ("id", "created_at", "model", "screen_accuracy", "box_accuracy",
          "train_images", "test_images", "note")


def prepare(database):
    database.execute(SCHEMA)


def _row(row):
    return {field: row[field] for field in FIELDS}


def get(database, identifier):
    row = database.execute("SELECT * FROM model_evals WHERE id=?", (identifier,)).fetchone()
    return _row(row) if row is not None else None


def record(database, *, model, screen_accuracy, box_accuracy, train_images, test_images, note=""):
    created_at = datetime.now(UTC).isoformat(timespec="seconds")
    cursor = database.execute(
        """INSERT INTO model_evals
           (created_at, model, screen_accuracy, box_accuracy, train_images, test_images, note)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (created_at, model.strip(), screen_accuracy, box_accuracy,
         train_images, test_images, note.strip()),
    )
    return get(database, cursor.lastrowid)


def runs(database, limit=30):
    """Newest first. A small limit keeps the dashboard payload and page short."""
    rows = database.execute(
        "SELECT * FROM model_evals ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
    return [_row(row) for row in rows]
