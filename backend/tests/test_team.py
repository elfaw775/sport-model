"""Exercise the shared server with separate browser sessions and disposable databases."""

import os
import sqlite3
import sys
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from backend import detector, screening, team
from backend.app import COOKIE, create_app
from backend.tests.test_api import sign_in_member, upload


PASSWORD = "private-test-only"


@pytest.fixture
def private_dir(tmp_path, monkeypatch):
    path = tmp_path / "共享 影像"
    for name in ("USERNAME", "PASSWORD", "DISPLAY_NAME", "SECURE_COOKIE"):
        monkeypatch.delenv("SPORT_MODEL_" + name, raising=False)
    monkeypatch.setenv("SPORT_MODEL_TEAM_DIR", str(path))
    return path


def add(username, name):
    team.manage("add", username, display_name=name, password=PASSWORD)


def login(client, username="reader", password=PASSWORD):
    return client.post("/api/login", json={"username": username, "password": password})


def test_private_configuration_never_falls_back_to_demo(private_dir, monkeypatch):
    with pytest.raises(ValueError, match="初始化"), TestClient(create_app()):
        pass
    assert not private_dir.exists()
    monkeypatch.setenv("SPORT_MODEL_USERNAME", "someone")
    with pytest.raises(ValueError, match="单用户"):
        create_app()
    monkeypatch.delenv("SPORT_MODEL_USERNAME")
    monkeypatch.setenv("SPORT_MODEL_TEAM_DIR", "")
    with pytest.raises(ValueError, match="SPORT_MODEL_TEAM_DIR"):
        create_app()


def test_private_accounts_separate_from_demo_with_same_directory_and_username(private_dir, monkeypatch):
    add("wangyiyi", "阅片人甲")
    with monkeypatch.context() as env:
        env.delenv("SPORT_MODEL_TEAM_DIR")
        with TestClient(create_app(private_dir)) as demo:
            sign_in_member(demo, "wangyiyi")
            public = upload(demo).json()
            demo_token = demo.cookies[COOKIE]
    with TestClient(create_app()) as server:
        assert server.get("/api/login-options").json() == {}
        assert server.get("/api/me", headers={"cookie": f"{COOKIE}={demo_token}"}).status_code == 401
        assert login(server, "wangyiyi", "wangyiyisportsHorse").status_code == 401
        assert login(server, "wangyiyi").is_success
        assert server.get("/api/me").json() == {
            "username": "wangyiyi", "display_name": "阅片人甲", "private_team": True, "admin": False}
        assert server.get("/api/cases").json() == []
        assert server.get("/api/cases/" + public["id"]).status_code == 404
    # A private DB accidentally renamed to the public filename must not be migrated.
    renamed = private_dir / "wrong"
    renamed.mkdir()
    team.database_path().rename(renamed / "cases.sqlite3")
    monkeypatch.delenv("SPORT_MODEL_TEAM_DIR")
    with pytest.raises(ValueError, match="账号模式"), TestClient(create_app(renamed)):
        pass


def test_account_commands_are_local_and_salted(private_dir, monkeypatch, capsys):
    for user, name in (("reader", "张医生"), ("reviewer", "李医生")):
        monkeypatch.setattr(sys, "argv", ["team", "add", user, name])
        monkeypatch.setattr(team, "getpass", lambda _: PASSWORD)
        team.main()
    assert PASSWORD not in capsys.readouterr().out
    path = team.database_path()
    if os.name == "posix":
        assert path.stat().st_mode & 0o077 == private_dir.stat().st_mode & 0o077 == 0
    with closing(sqlite3.connect(path)) as db:
        rows = db.execute("SELECT salt, password_hash, iterations FROM team_members").fetchall()
        assert len(rows) == 2
        assert rows[0][0] != rows[1][0] and rows[0][1] != rows[1][1]
        assert all(len(salt) == 16 and len(digest) == 32 and n >= 600_000 for salt, digest, n in rows)
    assert PASSWORD.encode() not in path.read_bytes()
    with pytest.raises(ValueError, match="已存在"):
        add("reader", "王医生")
    with pytest.raises(ValueError, match="已存在"):
        add("other", "李医生")
    with pytest.raises(ValueError, match="密码"):
        team.manage("passwd", "reader", password="short")


def test_live_account_lifecycle_revokes_sessions_and_preserves_authorship(private_dir):
    add("reader", "张医生")
    with TestClient(create_app()) as reader:
        assert login(reader).is_success
        case = reader.post("/api/visits", json={"horse_name": "样例"}).json()
        team.manage("passwd", "reader", password="other-test-secret")
        assert reader.get("/api/me").status_code == 401
        assert login(reader).status_code == 401
        assert login(reader, password="other-test-secret").is_success
        team.manage("disable", "reader")
        assert reader.get("/api/cases").status_code == 401
        assert login(reader, password="other-test-secret").status_code == 401
        add("reviewer", "李医生")
        assert login(reader, "reviewer").is_success
        assert reader.get("/api/cases").json() == [case]
        assert reader.get("/api/cases/" + case["id"]).json()["created_by"] == "reader"
        team.manage("enable", "reader")
        assert login(reader, password="other-test-secret").is_success


def test_two_members_cannot_silently_overwrite_metadata_or_sign_stale_evidence(private_dir, monkeypatch):
    add("reader", "张医生")
    add("reviewer", "李医生")
    monkeypatch.setattr(detector, "detect", lambda _: [])
    monkeypatch.setattr(screening, "classify", lambda _: None)
    with TestClient(create_app()) as a, TestClient(create_app()) as b:
        assert login(a).is_success and login(b, "reviewer").is_success
        case = upload(a).json()
        visit = "/api/cases/" + case["id"]
        image = case["images"][0]["url"]
        assert b.get(visit).json() == case
        assert b.get(image).content == a.get(image).content
        for path, key, field, choices in (
            (visit, "visit_revision", "comment", ["初诊", "复诊"]),
            (image, "metadata_revision", "quality", ["良好", "一般"]),
        ):
            assert a.patch(path, json={field: choices[0]}).status_code == 409
            with ThreadPoolExecutor(2) as pool:
                responses = list(pool.map(
                    lambda item: item[0].patch(path, json={field: item[1], key: 0}), zip([a, b], choices)))
            assert sorted(r.status_code for r in responses) == [200, 409]
            current = b.get(visit).json()
            record = current if path == visit else current["images"][0]
            assert record[key] == 1
            assert record[field] == choices[0 if responses[0].is_success else 1]
        assert a.post(visit + "/analyze").is_success
        detail = visit + "?include_signed_evidence=true"
        original = b.get(detail).json()["review_context"]
        draft = {"findings": "已核对", "conclusion": "", "revision": 0}
        assert a.put(visit + "/report", json=draft).is_success
        assert b.put(visit + "/report", json=draft).status_code == 409
        assert a.patch(visit, json={"comment": "更新", "visit_revision": 1}).is_success
        draft["revision"] = 1
        assert b.post(visit + "/review", json=draft).status_code == 409
        assert b.post(visit + "/review", json=draft | {"review_context": original}).status_code == 409
        current = b.get(detail).json()
        signed = b.post(visit + "/review", json=draft | {"review_context": current["review_context"]})
        assert signed.is_success, signed.text
        assert signed.json()["report"]["author"] == "张医生"
        assert signed.json()["reviewer"] == "李医生"
    with TestClient(create_app()) as restarted:
        assert login(restarted, "reviewer").is_success
        evidence = restarted.get(detail).json()["signed_evidence"]
        assert evidence["created_by"] == "reader"
        assert evidence["report"]["author"] == "张医生"
        assert evidence["reviewer"] == "李医生"
