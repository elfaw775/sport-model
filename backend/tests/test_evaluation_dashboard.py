"""Small SQLite-backed model evaluation dashboard (`/evaluation`, `/api/model-evals`)."""

import json

from fastapi.testclient import TestClient

from backend.app import create_app
from training.eval_hook import endpoint, film_accuracy, report


ENV_KEYS = ("SPORT_MODEL_TEAM_DIR", "SPORT_MODEL_USERNAME", "SPORT_MODEL_PASSWORD",
            "SPORT_MODEL_DISPLAY_NAME", "SPORT_MODEL_SECURE_COOKIE", "SPORT_MODEL_EVAL_URL")


def _clean(monkeypatch):
    for key in ENV_KEYS:
        monkeypatch.delenv(key, raising=False)


def _payload(**overrides):
    body = {"model": "V3-640-seed42", "screen_accuracy": 0.92, "box_accuracy": 0.64,
            "train_images": 128, "test_images": 12, "note": "IoU≥0.50 · 阈值 0.20"}
    body.update(overrides)
    return body


def test_model_eval_api_roundtrip_and_history(tmp_path, monkeypatch):
    _clean(monkeypatch)
    with TestClient(create_app(tmp_path)) as client:
        assert client.get("/api/model-evals").json() == {"latest": None, "runs": []}
        page = client.get("/evaluation")
        assert page.status_code == 200
        assert "text/html" in page.headers["content-type"]
        assert "模型评测" in page.text
        assert "../api/model-evals" in page.text

        saved = client.post("/api/model-evals", json=_payload())
        assert saved.status_code == 201
        row = saved.json()
        assert row["id"] == 1
        assert row["model"] == "V3-640-seed42"
        assert row["screen_accuracy"] == 0.92 and row["box_accuracy"] == 0.64
        assert row["train_images"] == 128 and row["test_images"] == 12
        assert row["created_at"].endswith("+00:00")

        second = client.post("/api/model-evals", json=_payload(model="V4-640", screen_accuracy=0.95,
                                                               box_accuracy=0.7, test_images=16))
        assert second.status_code == 201
        data = client.get("/api/model-evals").json()
        assert data["latest"]["model"] == "V4-640"
        assert [run["id"] for run in data["runs"]] == [2, 1]
        assert data["runs"][1]["screen_accuracy"] == 0.92

    # The rows live in SQLite: a new app process on the same directory sees them.
    with TestClient(create_app(tmp_path)) as client:
        assert client.get("/api/model-evals").json()["latest"]["model"] == "V4-640"


def test_model_eval_api_validates_the_four_metrics(tmp_path, monkeypatch):
    _clean(monkeypatch)
    with TestClient(create_app(tmp_path)) as client:
        for bad in (
            _payload(screen_accuracy=1.2),
            _payload(box_accuracy=-0.01),
            _payload(train_images=-1),
            _payload(test_images=12.5),
            _payload(note="x" * 301),
            {k: v for k, v in _payload().items() if k != "box_accuracy"},
            _payload(unexpected="x"),
        ):
            assert client.post("/api/model-evals", json=bad).status_code == 422
        assert client.get("/api/model-evals").json()["latest"] is None


def test_training_hook_posts_the_dashboard_payload(monkeypatch):
    captured = {}

    class Reply:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self):
            return json.dumps({"id": 7, "created_at": "2026-12-22T06:00:00+00:00"}).encode()

    def fake_urlopen(request, timeout=None):
        captured["url"] = request.full_url
        captured["body"] = json.loads(request.data.decode("utf-8"))
        captured["timeout"] = timeout
        return Reply()

    monkeypatch.setattr("training.eval_hook.urlopen", fake_urlopen)
    saved = report(model="V3-640", screen_accuracy=0.92, box_accuracy=0.64,
                   train_images=128, test_images=12, note="seed 42",
                   url="http://47.111.117.31:8765/api/model-evals")
    assert saved["id"] == 7
    assert captured["url"].endswith("/api/model-evals")
    assert captured["body"] == {"model": "V3-640", "screen_accuracy": 0.92, "box_accuracy": 0.64,
                                "train_images": 128, "test_images": 12, "note": "seed 42"}


def test_hook_endpoint_env_and_offline_failure(monkeypatch):
    monkeypatch.setenv("SPORT_MODEL_EVAL_URL", " http://10.0.0.5:8765/api/model-evals ")
    assert endpoint() == "http://10.0.0.5:8765/api/model-evals"
    assert endpoint("http://example.test/x") == "http://example.test/x"

    def boom(*args, **kwargs):
        raise OSError("offline")
    monkeypatch.setattr("training.eval_hook.urlopen", boom)
    # A network failure must not raise: training has already succeeded.
    assert report(model="m", screen_accuracy=0.5, box_accuracy=0.5,
                  train_images=1, test_images=1) is None


def test_film_accuracy_uses_any_box_over_threshold():
    labels = {"pos.jpg": [[0, 0, 10, 10]], "neg.jpg": []}
    predictions = {"pos.jpg": [{"score": 0.8}], "neg.jpg": [{"score": 0.1}]}
    assert film_accuracy(predictions, labels, 0.20) == 1.0
    assert film_accuracy({"pos.jpg": [{"score": 0.1}], "neg.jpg": []}, labels, 0.20) == 0.5
