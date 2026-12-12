"""Generate Pages results for the exact bytes of each public sample, or replay with --check."""
import argparse
import hashlib
from io import BytesIO
import json
import math
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend.demo_library import demo_library
from backend.models.registry import DETECTORS, DINO_SHA256

OUTPUTS = {key: ROOT / "backend/pages" / f"sample-results-{key}.json" for key in ("v2", "v3")}


def public_images():
    catalog, files = demo_library(ROOT / "training/data/sporthorse_v2")
    if len(catalog) != 84:
        raise ValueError(f"Expected 84 public images, found {len(catalog)}")
    seen = set()
    for item in catalog:
        raw = files[item["filename"]].read_bytes()
        digest = hashlib.sha256(raw).hexdigest()
        if digest in seen:
            raise ValueError(f"Duplicate public image: {item['filename']}")
        seen.add(digest)
        yield digest, raw


def header(key):
    spec = DETECTORS[key]
    return dict(version=1, slot_id=spec["slot_id"], key=key, model=spec["model_id"],
                sha256=spec["sha256"], threshold=spec["threshold"], screening_sha256=DINO_SHA256)


def generate():
    from PIL import Image, ImageOps
    from backend import detector, screening

    reports = {key: dict(header(key), images={}) for key in OUTPUTS}
    for digest, raw in public_images():
        # Decode the same bytes used for the key. Screening already applies EXIF.
        # Run it once per film, then both pinned ONNX locators sequentially.
        with Image.open(BytesIO(raw)) as image:
            film = screening.classify(image)
            original = ImageOps.exif_transpose(image)
            for key, report in reports.items():
                boxes = detector.detect(original, key=key)
                report["images"][digest] = dict(width=original.width, height=original.height,
                                                 screening=film, detections=boxes)
    return reports


def matches(saved, actual, field=None):
    """Allow CPU floating-point drift only for coordinates (pixels) and scores."""
    if type(saved) is not type(actual):
        return False
    if isinstance(actual, dict):
        return saved.keys() == actual.keys() and all(matches(saved[k], v, k) for k, v in actual.items())
    if isinstance(actual, list):
        return len(saved) == len(actual) and all(matches(a, b) for a, b in zip(saved, actual))
    if isinstance(actual, float) and field in {"score", "x1", "x2", "y1", "y2"}:
        return math.isclose(saved, actual, abs_tol=1e-5 if field == "score" else 0.02)
    return saved == actual


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Rerun inference and verify without writing")
    args = parser.parse_args()
    for key, report in generate().items():
        path = OUTPUTS[key]
        if args.check:
            if not matches(json.loads(path.read_bytes()), report):
                raise SystemExit(f"{path.name} differs from the public images or model outputs.")
        else:
            # One line per image keeps the download small and changes easy to review.
            images = report["images"]
            rows = [f'    "{digest}": ' + json.dumps(row, allow_nan=False, separators=(",", ":"))
                    for digest, row in images.items()]
            metadata = json.dumps(header(key), indent=2, allow_nan=False).removesuffix("\n}")
            path.write_text(metadata + ',\n  "images": {\n' + ",\n".join(rows) + "\n  }\n}\n", encoding="utf-8")
        print("Verified" if args.check else "Wrote", len(report["images"]), "results in", path.name)


if __name__ == "__main__":
    main()
