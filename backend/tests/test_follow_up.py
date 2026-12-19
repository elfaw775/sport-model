"""Follow-up identity, frozen review decisions and AI-assisted manual drafts."""
from concurrent.futures import ThreadPoolExecutor
import sqlite3
from uuid import uuid4

from fastapi.testclient import TestClient
import pytest

from backend import detector, screening
from backend.app import create_app
from backend.tests.test_api import append_image, client, login, picture, rectangle, sign_in_member, team, upload


def visit(session, name="岛屿", **values):
    response = session.post("/api/visits", json={"horse_name": name, **values})
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture
def analyzed(client, monkeypatch):
    login(client)
    path = "/api/cases/" + upload(client).json()["id"]
    assert append_image(client, path, picture(55, 41)).status_code == 201
    monkeypatch.setattr(screening, "classify", lambda _: {
        "model": "DINO-test", "score": .4, "threshold": .2, "predicted_positive": True})
    monkeypatch.setattr(detector, "detect", lambda im:
                        [{"x1": 1, "y1": 3, "x2": 20.5, "y2": 24, "score": .8}] if im.width == 32 else [])
    assert client.post(path + "/analyze").status_code == 200
    return path


def test_explicit_identity_selection_and_orphan_pruning(team, tmp_path, monkeypatch):
    assert team.get("/api/horses").status_code == 401
    sign_in_member(team, "wangyiyi")
    old, other = visit(team), visit(team)
    assert old["horse_id"] != other["horse_id"]
    assert old["horse_code"] == "H-" + old["horse_id"].replace("-", "")[:6].upper()
    sign_in_member(team, "zhushijia")
    study = upload(team, horse_id=old["horse_id"], horse_name="另一次登记").json()
    path = "/api/cases/" + study["id"]
    assert [v["id"] for v in study["horse_history"]] == [old["id"]]
    assert [v["visit_count"] for v in team.get("/api/horses?q=岛").json()] == [2, 1]
    found, = team.get("/api/horses", params={"q": old["horse_code"].lower()}).json()
    assert found["last_case_id"] == study["id"] and found["last_verdict"] is None
    history, = team.get("/api/cases/" + old["id"]).json()["horse_history"]
    assert history["primary_image_url"] == study["images"][0]["url"]
    assert history["horse_name"] == "另一次登记" and history["primary_projection"] == "侧位"
    assert upload(team, horse_id=old["horse_id"], follow_up_of=old["id"]).status_code == 422
    assert team.patch(path, json={"horse_id": "bad"}).status_code == 404
    moved = team.patch(path, json={"horse_id": "", "visit_revision": 0}).json()
    assert moved["horse_id"] not in {old["horse_id"], other["horse_id"]}
    assert moved["horse_history"] == [] and moved["visit_revision"] == 1
    assert team.patch(path, json={"horse_id": old["horse_id"], "visit_revision": 0}).status_code == 409
    assert team.patch(path, json={"horse_id": old["horse_id"]}).json()["horse_name"] == "另一次登记"
    assert len(team.get("/api/horses").json()) == 2
    monkeypatch.setenv("SPORT_MODEL_USERNAME", "outside")
    monkeypatch.setenv("SPORT_MODEL_PASSWORD", "test-password")
    with TestClient(create_app(tmp_path)) as outside:
        login(outside, "outside")
        assert outside.get("/api/horses").json() == []
        assert upload(outside, horse_id=old["horse_id"]).status_code == 404
        assert upload(outside, follow_up_of=old["id"]).status_code == 404
    for row in (study, old, other):
        assert team.delete("/api/cases/" + row["id"]).status_code == 204
    with sqlite3.connect(tmp_path / "cases.sqlite3") as db:
        assert db.execute("SELECT count(*) FROM horses").fetchone()[0] == 0


def test_legacy_names_untouched_until_concurrent_follow_up(client, tmp_path):
    login(client)
    with sqlite3.connect(tmp_path / "cases.sqlite3") as db:
        for _ in range(2):
            db.execute("INSERT INTO cases(owner,horse_name,created_at) VALUES ('demo','岛屿','2020-01-02')")
        db.execute("DROP INDEX cases_horse")
        db.execute("ALTER TABLE cases DROP COLUMN horse_id")
        db.execute("DROP TABLE horses")
        db.execute("ALTER TABLE case_reports DROP COLUMN verdict")
        for column in ("assist_source", "assist_index", "assist_model"):
            db.execute("ALTER TABLE image_annotations DROP COLUMN " + column)
    with TestClient(create_app(tmp_path)) as upgraded:
        login(upgraded)
        later, first = upgraded.get("/api/cases").json()
        assert all(record["horse_id"] is record["horse_code"] is None for record in (first, later))
        assert upgraded.get("/api/horses").json() == []
        with ThreadPoolExecutor(2) as pool:
            created = list(pool.map(lambda _: visit(upgraded, follow_up_of=first["id"]), range(2)))
        linked = upgraded.get("/api/cases/" + first["id"]).json()
        assert linked["horse_id"] == created[0]["horse_id"] == created[1]["horse_id"]
        assert linked["visit_revision"] == 1 and len(linked["horse_history"]) == 2
        assert upgraded.get("/api/cases/" + later["id"]).json()["horse_id"] is None
        assert upgraded.get("/api/horses").json()[0]["visit_count"] == 3


def test_decision_drafts_conflicts_and_frozen_followup(client, analyzed):
    path = analyzed
    detail = path + "?include_signed_evidence=true"
    old = client.get(detail).json()
    draft = {"findings": "", "conclusion": "", "revision": 0}
    assert client.put(path + "/report", json=draft | {"verdict": "other"}).status_code == 422
    def save(**values):
        return client.put(path + "/report", json=draft | values)

    assert save(verdict="uncertain").json()["report"]["revision"] == 1
    assert client.get("/api/horses").json()[0]["last_verdict"] is None
    assert save(verdict="fracture_seen").status_code == 409
    assert save(revision=1, findings="文本").json()["report"]["verdict"] == "uncertain"
    cleared = client.put(path + "/report", json={"revision": 2, "verdict": None}).json()["report"]
    assert cleared["findings"] == "文本" and "verdict" not in cleared
    assert save(revision=3, verdict="fracture_seen").json()["report"]["revision"] == 4
    assert save(revision=4, verdict="no_fracture").json()["report"]["revision"] == 5
    sign = draft | {"revision": 5, "review_context": old["review_context"]}
    assert client.patch(path, json={"horse_id": ""}).status_code == 200
    assert client.post(path + "/review", json=sign).status_code == 409
    linked = client.get(detail).json()
    another = visit(client, follow_up_of=old["id"])
    assert client.get(detail).json()["review_context"] == linked["review_context"]
    assert another["horse_history"][0]["verdict"] is None
    sign["review_context"] = linked["review_context"]
    signed = client.post(path + "/review", json=sign).json()
    assert signed["report"]["verdict"] == "no_fracture" and signed["empty_review_confirmed"] is False
    frozen = client.get(detail).json()["signed_evidence"]
    assert frozen["horse_id"] == another["horse_id"] and frozen["horse_code"] == another["horse_code"]
    assert "horse_history" not in frozen
    assert client.get("/api/horses").json()[0]["last_verdict"] == "no_fracture"
    assert client.get("/api/cases/" + another["id"]).json()["horse_history"][0]["verdict"] == "no_fracture"
    assert "未见骨折" in client.get(path + "/report/download").text
    assert client.patch(path, json={"horse_id": "", "horse_name": "后改"}).status_code == 200
    assert append_image(client, path, picture()).status_code == 201
    assert client.get(detail).json()["signed_evidence"] == frozen


def test_clear_last_decision_needs_empty_confirmation(client, analyzed):
    body = {"revision": 0, "verdict": "uncertain", "findings": "", "conclusion": ""}
    assert client.put(analyzed + "/report", json=body).status_code == 200
    blank = body | {"revision": 1, "verdict": None}
    assert client.post(analyzed + "/review", json=blank).status_code == 422
    cleared = client.post(analyzed + "/review", json=blank | {"empty_review_confirmed": True}).json()
    assert cleared["empty_review_confirmed"] and "verdict" not in cleared["report"]


def test_assisted_rectangle_provenance_and_replay(client, analyzed):
    images = client.get(analyzed).json()["images"]
    url, other = [im["url"] + "/annotations/" + str(uuid4()) for im in images]
    aid = {"candidate_index": 1, "model": images[0]["analysis"]["model"]}
    payload = rectangle() | {"ai_assist": aid}
    for invalid in (None, aid | {"candidate_index": 0}, aid | {"candidate_index": 2}, aid | {"model": "wrong"}):
        assert client.put(url, json=payload | {"ai_assist": invalid}).status_code == 422
    assert client.put(other, json=payload).status_code == 422
    assert client.put(url, json=payload | {"kind": "polygon"}).status_code == 422
    saved = client.put(url, json=payload).json()
    assert saved["annotation_revision"] == 1 and saved["images"][0]["annotations"][0]["ai_assist"] == aid
    assert client.put(url, json=payload).json() == saved
    assert client.put(url, json=rectangle()).status_code == 409
    rename = rectangle("人工核对") | {"revision": 1}
    for value in (None, aid, aid | {"model": "wrong"}):
        assert client.put(url, json=rename | {"ai_assist": value}).status_code == 422
    changed = client.put(url, json=rename).json()
    assert client.put(url, json=rename).json() == changed
    mark, = changed["images"][0]["annotations"]
    assert mark["ai_assist"] == aid and mark["source"] == "manual" and mark["revision"] == 2
    sign = {"verdict": "fracture_seen", "revision": 0}
    assert client.post(analyzed + "/review", json=sign).status_code == 409
    assert client.post(analyzed + "/review", json=sign | {"annotation_revision": 2}).status_code == 200
    html = client.get(analyzed + "/report/download").text
    assert "见骨折" in html and "AI 辅助起稿 · 候选 01" in html and "人工核对" in html
    assert client.delete(url + "?revision=2").status_code == 409
