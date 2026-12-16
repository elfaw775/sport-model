"""Explore fixed V2 localization limits on the audited December data.

No training, changes to production or cutoff selection on test data. The oracle
uses labels *after* inference. It is a geometric ceiling, never a predictor.
"""
from collections import Counter
from contextlib import redirect_stdout
import json
from pathlib import Path
import sys
import tempfile

import numpy as np
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import detector
from scripts.evaluate_models import localization
from training.data.prepare_20261212 import manifest, prepare
from training.scripts.compare_detectors import iou, truth

GRID = (.01, .025, .05, .075, .10, .15, .20, .25, .30, .40, .50, .60, .70, .80, .90, .95, .99, 1.001)
BUDGET = .5
FIELDS = ("x1", "y1", "x2", "y2")


def candidate_coverage(candidates, targets):
    """Maximum one-to-one matching of raw proposals before filtering at IoU .5."""
    edges = []
    for target in targets:
        lo = np.maximum(candidates[:, :2], target[:2])
        hi = np.minimum(candidates[:, 2:], target[2:])
        overlap = np.prod(np.maximum(hi-lo, 0), axis=1)
        union = (np.prod(candidates[:, 2:] - candidates[:, :2], axis=1)
                 + np.prod(np.subtract(target[2:], target[:2])) - overlap)
        edges.append(np.flatnonzero(overlap >= .5 * union))
    owner = {}

    def place(t, seen):
        for idx in edges[t]:
            if idx not in seen:
                seen.add(idx)
                if idx not in owner or place(owner[idx], seen):
                    owner[idx] = t
                    return True
        return False

    return sum(place(t, set()) for t in range(len(targets))), [len(e) > 0 for e in edges]


def windows(width, height):
    # Four overlapping crops fixed before looking at any annotations.
    w, h = round(.625 * width), round(.625 * height)
    return [(x, y, x+w, y+h) for y in (0, height-h) for x in (0, width-w)]


def proposals(image, session, window):
    x, y, right, bottom = window
    crop = image.crop(window)
    tensor, scale, left, top = detector._prepare(crop)
    raw, = session.run(None, {session.get_inputs()[0].name: tensor})
    if raw.shape != (1, 5, 8400) or not np.isfinite(raw).all():
        raise ValueError("Unexpected V2 output")
    boxes = detector._decode(raw, scale, left, top, *crop.size, threshold=min(GRID), nms_iou=.70)
    for b in boxes:
        for k, offset in zip(FIELDS, (x, y, x, y)):
            b[k] += offset
    r = raw[0].T
    corners = np.column_stack((r[:, :2] - r[:, 2:4]/2, r[:, :2] + r[:, 2:4]/2))
    mapped = (corners - [left, top, left, top]) / scale + [x, y, x, y]
    return boxes, np.clip(mapped, [x, y, x, y], [right, bottom, right, bottom])


def merge(boxes):
    kept = []
    for box in sorted(boxes, key=lambda row: -row["score"]):
        coords = [box[f] for f in FIELDS]
        if not any(iou(coords, [b[f] for f in FIELDS]) > .5 for b in kept):
            kept.append(box)
    return kept


def collect(folder, labels, session):
    results = {"full": {}, "full_plus_four_crops": {}}
    ceiling = {k: Counter() for k in results}
    for name, targets in labels.items():
        with Image.open(folder / name) as src:
            image = ImageOps.exif_transpose(src)
        full, raw = proposals(image, session, (0, 0, *image.size))
        crops = [proposals(image, session, win) for win in windows(*image.size)]
        results["full"][name] = full
        results["full_plus_four_crops"][name] = merge(full + [b for boxes, _ in crops for b in boxes])
        sx, sy = (round(s*detector.INPUT_SIZE/max(image.size))/s for s in image.size)
        for mode, pool in (("full", raw), ("full_plus_four_crops", np.vstack([raw]+[r for _,r in crops]))):
            count, covered = candidate_coverage(pool, targets)
            ceiling[mode]["max_one_to_one"] += count
            for (x, y, x2, y2), hit in zip(targets, covered):
                size = "small" if min((x2-x)*sx, (y2-y)*sy) < 32 else "other"
                ceiling[mode][size + "_targets"] += 1
                ceiling[mode][size + "_with_candidate"] += int(hit)
    return {mode: dict(ceiling=ceiling[mode], curve={k:localization(rows, labels, k) for k in GRID})
            for mode, rows in results.items()}


def select(curve):
    """Validation only. Maximize hits under a fixed false-box burden, breaking ties by fewer FPs."""
    feasible = [k for k, r in curve.items() if r["false_boxes_per_film"] <= BUDGET]
    return max(feasible, key=lambda k: (curve[k]["tp"], -curve[k]["fp"], -k))


def evaluate(folder):
    with redirect_stdout(sys.stderr):
        prepare("sporthorse_v3", folder, set())
    root = folder / "sporthorse_v3"
    session = detector.verified_session(detector.WEIGHTS, detector.WEIGHTS_SHA256)
    out = {"v2_sha256": detector.WEIGHTS_SHA256, "validation_fp_per_film_budget": BUDGET}
    out["val"] = collect(root/"images/val", truth("val", root), session)
    out["validation_cutoffs"] = {k:select(v["curve"]) for k,v in out["val"].items()}
    out["test"] = collect(root/"images/test", truth("test", root), session)
    additions = {Path(r["file"]).name for r in manifest(root/"source_manifest.tsv")
                 if r["status"] == "reviewed_fracture"}
    labels = {k:v for k,v in truth("train", root).items() if k in additions}
    if len(labels) != 69 or sum(map(len, labels.values())) != 76:
        raise ValueError("Collection changed")
    out["new_positives_only"] = collect(root/"images/train", labels, session)
    return out


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        print(json.dumps(evaluate(Path(tmp)), indent=2))
