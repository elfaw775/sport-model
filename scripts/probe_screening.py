"""Run counterfactual checks on the frozen whole-film model, with no retraining.

Stress conditions are artificial inputs, not additional cases. Historical
negatives were used to fit the deployed model. The new positives do not
support specificity or population-accuracy estimates. No images are saved.
"""
from collections import defaultdict
from contextlib import redirect_stdout
import json
import math
from pathlib import Path
import sys
import tempfile

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import screening
from training.data.prepare_20261212 import manifest, prepare
from training.scripts.compare_detectors import truth


def mask(tensor, bounds, boxes, mirrored=False):
    """Replace only the projected annotation rectangles with their channel means."""
    left, top, width, height, original_w, original_h = bounds
    out = tensor.copy()
    for x1, y1, x2, y2 in boxes:
        a = max(0, math.floor(x1 * width/original_w))
        b = max(0, math.floor(y1 * height/original_h))
        c = min(width, math.ceil(x2 * width/original_w))
        d = min(height, math.ceil(y2 * height/original_h))
        if mirrored:
            a, c = width - c, width - a
        roi = out[:, :, top+b:top+d, left+a:left+c]
        if not roi.size:
            raise ValueError("Empty annotation after projection")
        roi[:] = tensor[:, :, top+b:top+d, left+a:left+c].mean(axis=(2, 3), keepdims=True)
    return out


def variants(tensor, w, h, boxes):
    edge = screening.EDGE
    width, height = (max(1, round(s * (edge / max(w, h)))) for s in (w, h))
    left, top = (edge-width)//2, (edge-height)//2
    bounds = (left, top, width, height, w, h)
    yield "original", tensor
    yield "flip", np.ascontiguousarray(tensor[:, :, :, ::-1])
    # Blur only the valid region. The letterbox remains exactly the same.
    for sigma in (1., 2.):
        out = tensor.copy()
        inside = out[0, :, top:top+height, left:left+width]
        for channel in inside:
            channel[:] = cv2.GaussianBlur(channel, (0, 0), sigma)
        yield f"blur_sigma_{int(sigma)}", out
    # Destroy anatomy but retain the joint channel histogram and padding.
    out = tensor.copy()
    inside = out[:, :, top:top+height, left:left+width]
    order = np.random.default_rng(20261212).permutation(width*height)
    inside[:] = inside.reshape(1, 3, -1)[:, :, order].reshape(inside.shape)
    yield "shuffled_pixels", out
    if boxes:
        yield "annotation_mask", mask(tensor, bounds, boxes)
        # A paired spatial control, which may overlap the original lesion.
        yield "mirrored_mask", mask(tensor, bounds, boxes, mirrored=True)


def summarize(scores, cutoff):
    original = np.array(scores["original"])
    summary = {}
    for name, values in scores.items():
        data = np.array(values)
        if not data.size or data.shape != original.shape or not np.isfinite(data).all():
            raise ValueError("Missing or nonfinite predictions")
        summary[name] = dict(n=len(data), triggered=int(np.sum(data >= cutoff)),
                             switched=int(np.sum((data >= cutoff) != (original >= cutoff))),
                             median=float(np.median(data)), median_diff=float(np.median(data-original)))
    return summary


def evaluate(folder):
    with redirect_stdout(sys.stderr):
        prepare("sporthorse_v3", folder, set())
    root = folder / "sporthorse_v3"
    session, model, cutoff = screening._model()
    targets = truth("train", root)
    scores = defaultdict(lambda: defaultdict(list))
    for item in manifest(root/"source_manifest.tsv"):
        status = item["status"]
        if status not in ("reviewed_fracture", "v2_negative"):
            continue
        with Image.open(root/item["file"]) as src:
            if src.getexif().get(274, 1) != 1:
                raise ValueError("Recheck orientation and annotation coordinates")
            w, h = src.size
            tensor = screening._prepare(src)
        boxes = targets[Path(item["file"]).name] if status == "reviewed_fracture" else []
        for name, values in variants(tensor, w, h, boxes):
            score = session.run(["film_score"], {"pixel_values": values})[0].item()
            scores[status][name].append(score)
    if len(scores["reviewed_fracture"]["annotation_mask"]) != 69 or len(scores["v2_negative"]["original"]) != 16:
        raise ValueError("Stress cohorts changed")
    return dict(model=model, cutoff=cutoff, by_cohort={k:summarize(v, cutoff) for k,v in scores.items()})


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        print(json.dumps(evaluate(Path(tmp)), indent=2))
