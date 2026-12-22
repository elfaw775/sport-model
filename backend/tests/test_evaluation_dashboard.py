"""Public model evaluation dashboard (page + JSON API)."""

from fastapi.testclient import TestClient

from backend import evaluation
from backend.app import create_app


ENV_KEYS = ("SPORT_MODEL_TEAM_DIR", "SPORT_MODEL_USERNAME", "SPORT_MODEL_PASSWORD",
            "SPORT_MODEL_DISPLAY_NAME", "SPORT_MODEL_SECURE_COOKIE")


def _clean(monkeypatch):
    for key in ENV_KEYS:
        monkeypatch.delenv(key, raising=False)


def test_evaluation_payload_is_internally_consistent():
    report = evaluation.report()
    assert report["updated"] == "2026-12-22"
    assert report["nms"]["totals"]["before"] == 25
    assert report["nms"]["totals"]["after"] == 17
    assert report["nms"]["totals"]["duplicatesAfter"] == 1
    assert sum(s["wrongBefore"] for s in report["nms"]["splits"]) == 25
    assert sum(s["wrongAfter"] for s in report["nms"]["splits"]) == 17
    assert [s["hits"] for s in report["threeVote"]["stages"]] == [10, 16, 17, 16]
    assert [s["wrong"] for s in report["threeVote"]["stages"]] == [14, 14, 13, 9]
    assert report["threeVote"]["residual"] == {"hits": 17, "wrong": 8,
                                                "smallHits": 4, "historicalHits": 3}
    assert report["v3"]["single"]["val"]["v3"] == {"hits": 4, "wrong": 9, "missed": 8}
    assert report["v3"]["single"]["val"]["v2"]["wrong"] == 3
    assert [r["hits"] for r in report["v3"]["retrain"]["runs"]] == [14, 8, 19]
    assert [r["wrong"] for r in report["v3"]["retrain"]["runs"]] == [8, 7, 13]
    assert len(report["experiments"]) == 16
    assert report["wrist"]["aucDino"] == 0.619
    assert report["wrist"]["aucProjection"] == 0.623


def test_evaluation_dashboard_is_public_without_login(tmp_path, monkeypatch):
    _clean(monkeypatch)
    with TestClient(create_app(tmp_path)) as client:
        assert client.get("/api/me").status_code == 401
        response = client.get("/api/evaluation")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        data = response.json()
        assert data["nms"]["totals"]["after"] == 17
        assert len(data["experiments"]) == 16
        page = client.get("/evaluation")
        assert page.status_code == 200
        assert "text/html" in page.headers["content-type"]
        assert "模型评测看板" in page.text
        assert "../api/evaluation" in page.text
        assert "SPORT_MODEL_ADMINS" not in page.text
        assert page.headers["cache-control"] == "no-store"
        # The former admin-gated addresses are gone; no auth is needed anymore.
        assert client.get("/api/admin/evaluation").status_code == 404
        assert client.get("/admin/evaluation").status_code == 404


def test_evaluation_dashboard_still_works_when_logged_in(tmp_path, monkeypatch):
    _clean(monkeypatch)
    with TestClient(create_app(tmp_path)) as client:
        assert client.post("/api/login", json={"username": "wangyiyi",
                                                "password": "wangyiyisportsHorse"}).status_code == 200
        assert "admin" not in client.get("/api/me").json()
        assert client.get("/api/evaluation").status_code == 200
        assert client.get("/evaluation").status_code == 200
