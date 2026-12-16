"""Run from the repository root with python -m training.retrain."""
import argparse
from collections import Counter
import os
import re

from backend.models.registry import DINO_SHA256
from . import data, runner, yolo


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stage", choices=["prepare", "smoke", "cv", "refit"])
    parser.add_argument("--family", choices=["dino", "yolo", "both"], default="both")
    parser.add_argument("--batch", type=int, choices=(2, 4), default=4, help="YOLO batch size")
    parser.add_argument("--fetch", action="store_true", help="Download the pinned YOLO11s COCO checkpoint if absent")
    parser.add_argument("--tag", default="fetlock-153", help="Separate results under work/retrain/<tag>")
    args = parser.parse_args()
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}", args.tag):
        parser.error("Use a short tag containing letters, digits, _ or -")
    root = data.ROOT / "work" / "retrain" / args.tag
    films = data.load()
    if runner.digest(data.ROOT / "backend/models/dinov2-fetlock-84.onnx") != DINO_SHA256:
        raise ValueError("Unexpected DINOv2 graph")
    if args.fetch:
        yolo.initial_weights(fetch=True)
    if args.stage == "prepare":
        print("Verified", len(films), "films,", len({f.group for f in films}), "proxy groups,",
              sum(len(f.boxes) for f in films), "lesions. Frozen DINOv2 graph verified.")
        if yolo.INITIAL.exists():
            print("Verified COCO initialization:", yolo.initial_weights())
        else:
            print("Run prepare --fetch for the YOLO initialization before training.")
        for i in range(5):
            test = [f for f in films if f.fold == i]
            print("Fold", i, dict(Counter(f.source for f in test)), "boxes", sum(len(f.boxes) for f in test))
        return
    os.environ.setdefault("CUBLAS_WORKSPACE_CONFIG", ":4096:8")
    os.environ.setdefault("OMP_NUM_THREADS", "2")
    for family in ("dino", "yolo") if args.family == "both" else (args.family,):
        runner.run(films, root, args.stage, family, args.batch)


if __name__ == "__main__":
    main()
