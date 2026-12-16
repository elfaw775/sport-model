"""Fail the release if an unpublished detector, model shard or legacy app is present."""
from hashlib import sha256
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.models.registry import DETECTORS, DINO_SHA256


def verify(root):
    models = root / "models"
    catalog = json.loads((models / "detectors.json").read_bytes())
    if catalog["default"] != "v2" or [d["key"] for d in catalog["detectors"]] != ["v2"]:
        raise ValueError("Only V2 may be published")
    locator, = catalog["detectors"]
    if (locator["sha256"], locator["threshold"], locator["nms_iou"]) != (DETECTORS["v2"]["sha256"], .20, .50):
        raise ValueError("Unexpected V2 configuration")
    checksums = [DINO_SHA256, locator["sha256"], catalog["wasm_sha256"]]
    if catalog["screening_sha256"] != DINO_SHA256 or [f["sha256"] for f in catalog["pack"]["files"]] != checksums:
        raise ValueError("Unexpected model pack contents")
    expected = set()
    for key in checksums:
        path = models / "chunks" / f"{key}.json"
        expected.add(path)
        digest = sha256()
        for part in json.loads(path.read_bytes())["parts"]:
            chunk = models / "chunks" / (part["sha256"] + ".bin")
            expected.add(chunk)
            data = chunk.read_bytes()
            if sha256(data).hexdigest() != part["sha256"]:
                raise ValueError(f"Damaged chunk: {chunk}")
            digest.update(data)
        if digest.hexdigest() != key:
            raise ValueError(f"Model reassembly failed: {key}")
    if expected != set((models / "chunks").iterdir()):
        raise ValueError("Unexpected model shards")
    if list((root / "legacy").iterdir()) != [root / "legacy/index.html"]:
        raise ValueError("The archive must contain only the read-only viewer")
    if any(root.rglob("*.onnx")) or any(root.rglob("example-reports-*.json")):
        raise ValueError("Unexpected model or experimental reports")
    print("Release verified: V2 only, NMS 0.50, shared DINOv2, read-only legacy archive.")


if __name__ == "__main__":
    verify(ROOT / "work/pages-build/sport-model")
