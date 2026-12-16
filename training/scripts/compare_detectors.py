"""Score last-epoch checkpoints and the shipped detector against the corrected labels."""
import argparse
from collections import Counter
import json
from pathlib import Path
import sys

from PIL import Image


ROOT = Path(__file__).resolve().parents[2]
WORK = ROOT / "work/model-comparison"
sys.path.insert(0, str(ROOT))


def truth(split, dataset=WORK / "dataset"):
    result = {}
    for path in sorted((dataset / "images" / split).iterdir()):
        with Image.open(path) as image:
            width, height = image.size
        lines = (dataset / "labels" / split / (path.stem + ".txt")).read_text(encoding="utf-8").splitlines()
        boxes = []
        for line in lines:
            cls, cx, cy, bw, bh = map(float, line.split())
            assert cls == 0
            boxes.append(((cx-bw/2)*width, (cy-bh/2)*height, (cx+bw/2)*width, (cy+bh/2)*height))
        result[path.name] = boxes
    return result


def iou(box, target):
    left, top = max(box[0],target[0]), max(box[1],target[1])
    right, bottom = min(box[2],target[2]), min(box[3],target[3])
    overlap = max(0, right-left) * max(0, bottom-top)
    area = (box[2]-box[0])*(box[3]-box[1]) + (target[2]-target[0])*(target[3]-target[1])
    return overlap / max(area-overlap, 1e-12)


def match_boxes(boxes, targets, cutoff):
    """Greedy one-to-one matches in descending score order, retaining target identities."""
    remaining = list(range(len(targets)))
    fp = duplicates = 0
    for hit in sorted(boxes, key=lambda item: -item["score"]):
        if hit["score"] < cutoff:
            continue
        box = [hit[key] for key in ("x1","y1","x2","y2")]
        overlaps = [iou(box, target) for target in targets]
        best = max(remaining, key=overlaps.__getitem__, default=None)
        if best is not None and overlaps[best] >= .5:
            remaining.remove(best)
        else:
            fp += 1
            duplicates += int(max(overlaps, default=0) >= .5)
    return remaining, fp, duplicates


def counts(predictions, labels, cutoff):
    if predictions.keys() != labels.keys():
        raise ValueError("Prediction and label sets differ")
    tally = Counter(tp=0,fp=0,fn=0)
    for name, targets in labels.items():
        remaining, fp, _ = match_boxes(predictions[name], targets, cutoff)
        tally.update(tp=len(targets)-len(remaining), fp=fp, fn=len(remaining))
    return dict(tally)


def select_operating_point(predictions, labels):
    """Pick the cutoff on validation only, with at most one false-positive box per film on average."""
    grid = [.01, .025, .05, .075, .10, .15, .20, .25, .30, .40, .50, .60, .70, .80, .90, .95, .99, 1.001]
    options = [(threshold, counts(predictions, labels, threshold)) for threshold in grid]
    feasible = [(threshold, score) for threshold, score in options if score["fp"] <= len(labels)]
    threshold, _ = max(feasible, key=lambda candidate: (candidate[1]["tp"], -candidate[1]["fp"], -candidate[0]))
    return threshold


def shipped():
    from backend import detector
    from backend.onnx_models import verified_session
    import numpy as np
    session = verified_session(
        ROOT / "frontend/legacy/public/models/model-accurate.onnx",
        "2174b21e3a81b740a07d7369ef5677a91fc097ffd4beb92b0d832a421d0825cb",
    )
    folder = WORK / "shipped"
    folder.mkdir(exist_ok=True)
    for split in ("val","test"):
        records = {}
        for path in (WORK / "dataset/images" / split).iterdir():
            with Image.open(path) as image:
                # Historical v2 used Pillow bilinear resizing before the ONNX forward pass.
                scale = 640 / max(image.size)
                size = tuple(max(1, int(v * scale + 0.5)) for v in image.size)
                left, top = ((640 - v) // 2 for v in size)
                canvas = Image.new("RGB", (640, 640), (114, 114, 114))
                canvas.paste(image.convert("RGB").resize(size, Image.Resampling.BILINEAR), (left, top))
                tensor = np.ascontiguousarray(np.asarray(canvas, dtype=np.float32).transpose(2, 0, 1)[None] / 255)
                output, = session.run(None, {session.get_inputs()[0].name: tensor})
                records[path.name] = detector._decode(output, scale, left, top, *image.size, threshold=.01, nms_iou=.70)
        (folder / (split + "_predictions.json")).write_text(json.dumps(records,ensure_ascii=False))


def score_run(folder, validation_filename="val_predictions.json"):
    labels = {split: truth(split) for split in ("val", "test")}
    filenames = {"val": validation_filename, "test": "test_predictions.json"}
    predicted = {split: json.loads((folder / filenames[split]).read_text()) for split in labels}
    threshold = select_operating_point(predicted["val"], labels["val"])
    report = {"val_selected_cutoff": threshold}
    for key, cutoff in (("fixed_0.15", .15), ("val_selected", threshold)):
        report[key] = {split: counts(predicted[split], labels[split], cutoff) for split in labels}
    return report


def compare():
    return {name: score_run(WORK / name, "predictions.json" if name == "frcnn" else "val_predictions.json")
            for name in ("shipped", "yolo", "frcnn")}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--shipped",action="store_true",help="Export shipped ONNX predictions (backend dependencies required)")
    parser.add_argument("--candidate", type=Path, help="Score one training output directory and print its metrics as JSON")
    args = parser.parse_args()
    if args.shipped:
        shipped()
    elif args.candidate:
        print(json.dumps(score_run(args.candidate), indent=2))
    else:
        report = json.dumps(compare(), indent=2)
        (WORK / "comparison.json").write_text(report + "\n")
        print(report)
