"""Benchmark one private team upload + analysis over loopback HTTP per case.

Run python scripts/benchmark_team.py with backend dependencies and httpx installed.
One cold request pair includes first ONNX use, excluding server startup and login.
The warm sample is five serial passes over six bundled films. Timings include
SQLite writes but no browser rendering, WAN transfer or concurrent clients.
No external server, account or existing database is used.
"""
from contextlib import closing, contextmanager
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import sys
from tempfile import TemporaryDirectory
from threading import Thread
from time import monotonic, perf_counter, sleep
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
HOST = "127.0.0.1"
ROUNDS = 5


@contextmanager
def serve(app):
    import uvicorn

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind((HOST, 0))
        port = listener.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(app, host=HOST, port=port, access_log=False, log_level="error"))
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            deadline = monotonic() + 20
            while not server.started:
                if not thread.is_alive() or monotonic() >= deadline:
                    raise RuntimeError("Local benchmark server failed to start")
                sleep(0.025)
            yield f"http://{HOST}:{port}"
        finally:
            server.should_exit = True
            thread.join(timeout=15)
            if thread.is_alive():
                raise RuntimeError("Local benchmark server did not stop")


def measure(client, sample, slot, detector):
    name, projection, raw = sample
    start = perf_counter()
    upload = client.post("/api/cases", files={"image": (name, raw, "image/jpeg")},
                         data=dict(horse_name="benchmark", projection=projection,
                                   quality_confirmed="true", slot_id=slot, detector=detector))
    upload.raise_for_status()
    case = upload.json()
    if case["status"] != "uploaded" or case["slot_id"] != slot:
        raise RuntimeError(f"Invalid upload for {name}")
    uploaded = perf_counter()
    response = client.post(f"/api/cases/{case['id']}/analyze")
    end = perf_counter()
    response.raise_for_status()
    row = response.json()
    if (row["id"] != case["id"] or row["status"] != "analyzed"
            or row["images"][0]["analysis"]["detector"] != detector):
        raise RuntimeError(f"Invalid analysis for {name}")
    return dict(upload_ms=(uploaded-start)*1000, analyze_ms=(end-uploaded)*1000, total_ms=(end-start)*1000)


def verify(path, expected, detector):
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        rows = db.execute("""
            SELECT filename, original, result FROM cases AS c
            JOIN case_images AS i ON c.number=i.case_number
            JOIN image_analyses AS a USING(case_number, position)
            WHERE c.status='analyzed' ORDER BY c.number, i.position
        """)
        for row, (name, _, raw) in zip(rows, expected, strict=True):
            if row[0] != name or row[1] != raw or json.loads(row[2])["detector"] != detector:
                raise RuntimeError(f"Stored film or analysis mismatch for {name}")
        if db.execute("PRAGMA quick_check").fetchone() != ("ok",):
            raise RuntimeError("Database verification failed")


def main():
    import httpx
    import onnxruntime as ort

    ort.disable_telemetry_events()

    sys.path.insert(0, str(ROOT))
    from backend.demo_library import demo_library
    from backend.models.registry import FETLOCK_SLOT
    from backend.team import manage
    from scripts.benchmark_inference import SAMPLES, stats

    catalog, paths = demo_library(ROOT / "training/data/sporthorse_v2")
    views = {r["filename"]: r["projection"] for r in catalog}
    films = [(name, views[name], paths[name].read_bytes()) for name in SAMPLES]
    sequence = films[:1] + films * ROUNDS
    detector = FETLOCK_SLOT["detector"]
    password = secrets.token_urlsafe(32)
    with TemporaryDirectory(prefix="sport-model-bench-") as home, patch.dict(os.environ):
        for key in tuple(os.environ):
            if key.startswith("SPORT_MODEL_"):
                del os.environ[key]
        os.environ.update(SPORT_MODEL_TEAM_DIR=home, SPORT_MODEL_SECURE_COOKIE="0")
        manage("add", "benchmark", display_name="性能评估", password=password)
        from backend.app import create_app

        with serve(create_app(home)) as url, httpx.Client(base_url=url, trust_env=False, timeout=60) as client:
            client.post("/api/login", json=dict(username="benchmark", password=password)).raise_for_status()
            cold, *warm = [measure(client, sample, FETLOCK_SLOT["id"], detector) for sample in sequence]
        verify(Path(home).resolve() / "team.sqlite3", sequence, detector)

    report = dict(detector=detector, films=SAMPLES, rounds=ROUNDS, verified_cases=len(sequence),
                  cold={key: round(value, 3) for key, value in cold.items()},
                  warm={key.removesuffix("_ms"): stats([item[key] for item in warm]) for key in cold})
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
