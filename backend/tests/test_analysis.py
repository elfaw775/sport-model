"""Multi-film compatibility, concurrency and provenance for the server adapter."""

import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

from backend import detector, screening
from backend.app import create_app
from backend.tests.test_api import append_image, client, login, picture, upload


@pytest.fixture
def study(client, monkeypatch):
    login(client)
    path = "/api/cases/" + upload(client, detector="v2").json()["id"]
    assert append_image(client, path, picture(70, 90)).status_code == 201
    monkeypatch.setattr(screening, "classify", lambda image: {
        "model": "DINO-ref", "score": image.width/100, "threshold": .5, "predicted_positive": image.width >= 50})
    monkeypatch.setattr(detector, "detect", lambda image: [] if image.width < 50 else [
        {"x1": 4, "y1": 5, "x2": 8, "y2": 20, "score": .6}])
    return path


def test_prior_env_does_not_reenable_v3(tmp_path, monkeypatch):
    monkeypatch.setenv("SPORT_MODEL_ENABLE_V3", "1")
    with TestClient(create_app(tmp_path)) as server:
        assert server.get("/api/model-catalog").json()["detectors"] == [detector.V2]
        assert server.get("/static/example-reports-v3.json").status_code == 404
        assert server.get("/example-reports-v3.json").status_code == 404


def test_server_only_offers_the_registered_v2_pipeline(client, tmp_path):
    catalog = client.get("/api/model-catalog").json()
    assert catalog["slots"] == client.get("/api/model-slots").json()
    assert catalog["default"] == "v2" and catalog["detectors"] == [detector.V2]
    login(client)
    for key in ("v3", "", "unknown", ["v3", "v2"]):
        assert upload(client, detector=key).status_code == 422
    assert client.post("/api/visits", json={"horse_name": "追风", "detector": "v3"}).status_code == 422
    assert not client.get("/api/cases").json()
    case = upload(client).json()
    path = "/api/cases/" + case["id"]
    assert case["images"][0]["analysis"] is None
    assert case["pending_detector"] == "v2"
    assert client.post(path + "/analyze/v3").status_code == 422
    # A stored slot must be honored even if a client omits it.
    with sqlite3.connect(tmp_path / "cases.sqlite3") as db:
        assert db.execute("SELECT slot_id FROM cases").fetchone()[0] == "fetlock-fracture"
        db.execute("UPDATE cases SET slot_id='carpus-osteophyte'")
    assert client.get(path).json()["slot_id"] == "carpus-osteophyte"
    assert client.post(path + "/analyze").status_code == 422
    assert append_image(client, path, picture()).status_code == 409


def test_each_film_keeps_its_own_evidence_and_late_images_are_comparisons(client, tmp_path, study):
    case = client.post(study + "/analyze").json()
    primary, other = [image["analysis"] for image in case["images"]]
    for field in ("model", "threshold", "detections", "screening", "analyzed_at", "slot_id"):
        assert case[field] == primary[field]
    assert not primary["detections"] and other["detections"][0]["score"] == .6
    assert not primary["screening"]["predicted_positive"] and other["screening"]["predicted_positive"]
    assert other["detector"] == primary["detector"] == "v2"
    assert other["sha256"] == primary["sha256"] == detector.WEIGHTS_SHA256
    updated = append_image(client, study, picture(64, 81)).json()
    assert updated["images"][-1]["analysis"] is None
    assert client.post(study + "/review", json={"note": "逐片核对"}).is_success
    signed = client.get(study + "?include_signed_evidence=true").json()["signed_evidence"]
    assert signed["images"] == updated["images"]
    report = client.get(study + "/report/download").text
    assert report.count("DINO-ref") == 2 and report.count("仅供对照") == 1
    assert report.index("附图 1") < report.index("候选区域　1 个") < report.index("附图 2")
    assert client.delete(study).is_success
    with sqlite3.connect(tmp_path / "cases.sqlite3") as db:
        assert db.execute("SELECT count(*) FROM image_analyses").fetchone()[0] == 0


def test_legacy_signed_snapshot_is_read_without_updating_original_json(client, tmp_path, study):
    client.post(study + "/analyze").raise_for_status()
    client.post(study + "/review", json={"note": "历史"}).raise_for_status()
    with sqlite3.connect(tmp_path / "cases.sqlite3") as db:
        old = json.loads(db.execute("SELECT evidence FROM signed_reports").fetchone()[0])
        old.pop("slot_id")
        for image in old["images"]:
            image.pop("analysis")
        frozen = json.dumps(old)
        db.execute("UPDATE signed_reports SET evidence=?", (frozen,))
        db.execute("DELETE FROM image_analyses")
    case = client.get(study + "?include_signed_evidence=true").json()
    for record in (case, case["signed_evidence"]):
        first, second = record["images"]
        assert first["analysis"]["screening"] == case["screening"]
        assert first["analysis"]["sha256"] is None and second["analysis"] is None
    assert client.get(study + "/report/download").text.count("DINO-ref") == 1
    with sqlite3.connect(tmp_path / "cases.sqlite3") as db:
        assert db.execute("SELECT evidence FROM signed_reports").fetchone()[0] == frozen


def test_failed_second_film_leaves_no_partial_results(client, monkeypatch, study):
    before = client.get(study).json()
    def broken(image):
        if image.width == 70:
            raise ValueError("unavailable")
        return []

    with monkeypatch.context() as m:
        m.setattr(detector, "detect", broken)
        error = client.post(study + "/analyze")
        assert error.status_code == 503 and "第 2 张" in error.json()["detail"]
    assert client.get(study).json() == before
    assert client.post(study + "/analyze").is_success


def test_attaching_during_inference_cannot_leave_partial_run(client, monkeypatch, study):
    def adding(image):
        if image.width == 70:
            assert append_image(client, study, picture(77, 55)).is_success
        return []

    with monkeypatch.context() as m:
        m.setattr(detector, "detect", adding)
        assert client.post(study + "/analyze").status_code == 409
    case = client.get(study).json()
    assert case["status"] == "uploaded" and len(case["images"]) == 3
    assert all(image["analysis"] is None for image in case["images"])
    assert all(image["analysis"] for image in client.post(study + "/analyze").json()["images"])


def test_concurrent_projection_edit_invalidates_batch(client, monkeypatch, study):
    def editing(image):
        if image.width == 70:
            client.patch(study + "/images/primary", json={"projection": "斜位"}).raise_for_status()
        return []

    monkeypatch.setattr(detector, "detect", editing)
    assert client.post(study + "/analyze").status_code == 409
    case = client.get(study).json()
    assert case["images"][0]["projection"] == "斜位"
    assert all(image["analysis"] is None for image in case["images"])


def test_companion_detections_must_fit_that_image(client, monkeypatch, study):
    def invalid(image):
        return [] if image.width == 32 else [{"x1": 1, "y1": 1, "x2": 71, "y2": 3, "score": .8}]

    monkeypatch.setattr(detector, "detect", invalid)
    assert client.post(study + "/analyze").status_code == 503
    assert all(image["analysis"] is None for image in client.get(study).json()["images"])


def test_opt_in_v3_uses_real_models_and_retains_signed_provenance(client, tmp_path):
    with TestClient(create_app(tmp_path, research_v3=True)) as enabled:
        spec = detector.DETECTORS["v3"]
        catalog = enabled.get("/api/model-catalog").json()
        assert catalog["default"] == "v2" and catalog["detectors"] == [detector.V2, spec]
        login(enabled)
        primary = enabled.get("/api/demo-images/XR-018.jpg").raise_for_status().content
        second = enabled.get("/api/demo-images/XR-014.jpg").raise_for_status().content
        case = upload(enabled, primary, detector="v3", projection="正位").json()
        path = "/api/cases/" + case["id"]
        assert append_image(enabled, path, second, projection="侧位").json()["pending_detector"] == "v3"
        assert enabled.post(path + "/analyze").status_code == 409
        assert enabled.post(path + "/analyze/unknown").status_code == 422
        result = enabled.post(path + "/analyze/v3").raise_for_status().json()
        assert "pending_detector" not in result
        assert result["model"] == spec["model_id"]
        for image, count in zip(result["images"], (2, 3), strict=True):
            evidence = image["analysis"]
            assert evidence["detector"] == "v3" and evidence["sha256"] == spec["sha256"]
            assert evidence["threshold"] == spec["threshold"]
            assert evidence["nms_iou"] == spec["nms_iou"]
            assert evidence["screening"]["model"].startswith("DINOv2-Small-refit84@")
            assert len(evidence["detections"]) == count
        assert result["detections"][0]["score"] == pytest.approx(.42664352, abs=1e-4)
        assert enabled.post(path + "/analyze/v2").status_code == 409
        enabled.post(path + "/review", json={"note": "已核对实验权重"}).raise_for_status()
    # The original server has V3 switched off and still renders the immutable evidence.
    login(client)
    snapshot = client.get(path + "?include_signed_evidence=true").json()["signed_evidence"]
    assert snapshot["images"] == result["images"]
    assert spec["model_id"] in client.get(path + "/report/download").text


def test_pending_v3_never_falls_back_silently(client, tmp_path, monkeypatch):
    with TestClient(create_app(tmp_path, research_v3=True)) as enabled:
        login(enabled)
        for key in (["v3", "v3"], "", "V3", "future"):
            assert upload(enabled, detector=key).status_code == 422
        assert upload(enabled, detector="v3", slot_id="carpus-osteophyte").status_code == 422
        case = upload(enabled, detector="v3").json()
        path = "/api/cases/" + case["id"]
        changed = enabled.post(path + "/images", files={"image": ("test.png", picture())},
                               data={"detector": "v2", "quality_confirmed": "true", "projection": "侧位"})
        assert changed.status_code == 422
    login(client)
    assert client.post(path + "/analyze").status_code == 409
    assert client.post(path + "/analyze/v3").status_code == 422
    assert client.get(path).json() == case
    monkeypatch.setattr(detector, "detect", lambda _: [])
    monkeypatch.setattr(screening, "classify", lambda _: None)
    explicit = client.post(path + "/analyze/v2").raise_for_status().json()
    assert explicit["model"] == detector.MODEL_ID and "pending_detector" not in explicit


def test_default_route_ignores_query_model_and_v3_failures_preserve_originals(client, tmp_path, monkeypatch):
    monkeypatch.setattr(screening, "classify", lambda _: None)
    def detect(image, *, key="v2"):
        if key == "v3" and image.width == 60:
            raise ValueError("experimental detector unavailable")
        return []
    monkeypatch.setattr(detector, "detect", detect)
    with TestClient(create_app(tmp_path, research_v3=True)) as enabled:
        login(enabled)
        path = "/api/cases/" + upload(enabled).json()["id"]
        before = append_image(enabled, path, picture(60, 80)).json()
        assert enabled.post(path + "/analyze/v3").status_code == 503
        assert enabled.get(path).json() == before
        result = enabled.post(path + "/analyze?key=v3").raise_for_status().json()
        assert all(image["analysis"]["detector"] == "v2" for image in result["images"])
