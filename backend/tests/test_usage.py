"""First-party SQLite access log shown on the internal /evaluation page."""

import sqlite3
from datetime import UTC, datetime, timedelta

from fastapi.testclient import TestClient

from backend import usage
from backend.app import create_app


ENV_KEYS = ("SPORT_MODEL_TEAM_DIR", "SPORT_MODEL_USERNAME", "SPORT_MODEL_PASSWORD",
            "SPORT_MODEL_DISPLAY_NAME", "SPORT_MODEL_SECURE_COOKIE")


def _clean(monkeypatch):
    for key in ENV_KEYS:
        monkeypatch.delenv(key, raising=False)


def test_usage_middleware_records_pages_and_skips_assets(tmp_path, monkeypatch):
    _clean(monkeypatch)
    with TestClient(create_app(tmp_path)) as client:
        assert client.get("/api/usage").json()["summary"] == {
            "requests": 0, "pageviews": 0, "visitors": 0, "errors": 0}
        assert client.get("/").status_code == 200
        assert client.get("/static/styles.css").status_code == 200
        assert client.get("/api/model-slots").status_code == 200
        assert client.get("/api/does-not-exist").status_code == 404

        data = client.get("/api/usage").json()
        assert data["summary"]["pageviews"] == 1
        assert data["summary"]["requests"] == 3     # /, /api/model-slots, 404; usage + static skipped
        assert data["summary"]["visitors"] == 1
        assert data["summary"]["errors"] == 1
        paths = [item["path"] for item in data["recent"]]
        assert paths[0] == "/api/does-not-exist"
        assert "/api/usage" not in paths
        assert "/static/styles.css" not in paths
        assert any(item["path"] == "/" and item["page"] for item in data["recent"])
        assert len(data["daily"]) == 7 and data["daily"][-1]["pageviews"] == 1
        assert data["top_paths"][0]["path"] in {"/", "/api/model-slots", "/api/does-not-exist"}
        assert data["top_ips"] and data["top_ips"][0]["ip"]


def test_usage_attributes_logged_in_requests(tmp_path, monkeypatch):
    _clean(monkeypatch)
    with TestClient(create_app(tmp_path)) as client:
        assert client.post("/api/login", json={"username": "wangyiyi",
                                               "password": "wangyiyisportsHorse"}).status_code == 200
        assert client.get("/api/me").status_code == 200
        data = client.get("/api/usage").json()
        assert any(item["path"] == "/api/me" and item["username"] == "wangyiyi"
                   for item in data["recent"])


def test_usage_summary_groups_by_utc8_day_and_respects_retention(tmp_path, monkeypatch):
    database = sqlite3.connect(":memory:")
    database.row_factory = sqlite3.Row
    usage.prepare(database)
    now = datetime(2026, 12, 25, 18, 0, tzinfo=UTC)   # 2026-12-26 02:00 in UTC+8
    usage.record(database, method="GET", path="/", status=200, duration_ms=3,
                 ip="1.1.1.1", page=True, now=now)
    usage.record(database, method="GET", path="/api/me", status=401, duration_ms=2,
                 ip="1.1.1.1", now=now)
    usage.record(database, method="GET", path="/", status=200, duration_ms=4,
                 ip="2.2.2.2", page=True, now=now - timedelta(days=1))
    old = now - timedelta(days=91)
    usage.record(database, method="GET", path="/old", status=200, duration_ms=1,
                 ip="9.9.9.9", now=old)
    usage.prepare(database)   # prunes rows older than 90 days
    assert database.execute("SELECT COUNT(*) FROM access_log WHERE path='/old'").fetchone()[0] == 0

    data = usage.summary(database, now=now)
    assert data["today"] == "2026-12-26"
    assert data["summary"] == {"requests": 2, "pageviews": 1, "visitors": 1, "errors": 1}
    assert len(data["daily"]) == 7
    assert data["daily"][-1]["day"] == "2026-12-26"
    assert data["daily"][-2]["day"] == "2026-12-25"
    assert data["daily"][-2]["pageviews"] == 1
