"""Send a finished training run's headline metrics to the /evaluation dashboard.

Usage (from the local training checkout):

    python -m training.eval_hook --model V3-640 \\
        --screen-accuracy 0.92 --box-accuracy 0.64 \\
        --train-images 128 --test-images 12 --note "seed 42"

The server address defaults to the ECS workbench and can be changed with
SPORT_MODEL_EVAL_URL (or --url). A failed POST only prints a warning: a
network problem must never discard or fail an otherwise successful training.

Metric meanings (both are fractions in [0, 1]):
  screen_accuracy  whole-film "lesion present?" accuracy = correct films / all films
  box_accuracy     localization precision = matched boxes / all predicted boxes (IoU>=0.50)
"""

import argparse
import csv
import json
import os
import sys
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

DEFAULT_URL = "http://47.111.117.31:8765/api/model-evals"
ROOT = Path(__file__).resolve().parents[1]
HISTORICAL_OOF = ROOT / "image-study/published/cv84/three-model-oof.csv"


def _historical_dino_oof(path=HISTORICAL_OOF):
    """Map historical film stems to strict 5-fold out-of-fold DINOv2 binary decisions."""
    if not path.is_file():
        return {}
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return {row["image"]: bool(int(row["dino"])) for row in csv.DictReader(stream)}


def workbench_screen_accuracy(labels, image_dir, *, oof_path=HISTORICAL_OOF, classify_fn=None):
    """Whole-film screening accuracy using the actual workbench DINOv2 screener.

    Historical 84 films use strict 5-fold out-of-fold decisions (avoiding in-sample
    inflation from refit84); unseen films run live `backend.screening.classify`.
    Returns `(accuracy, source_tag)`.
    """
    if not labels:
        return 0.0, "empty"
    oof = _historical_dino_oof(oof_path)
    correct = used_oof = used_live = 0
    for name, targets in labels.items():
        stem = Path(name).stem
        if stem in oof:
            flagged = oof[stem]
            used_oof += 1
        else:
            if classify_fn is None:
                from PIL import Image, ImageOps
                from backend import screening

                def classify_fn(path):
                    with Image.open(path) as img:
                        return bool(screening.classify(ImageOps.exif_transpose(img))["predicted_positive"])

            flagged = bool(classify_fn(Path(image_dir) / name))
            used_live += 1
        correct += int(flagged == bool(targets))
    tag = "DINOv2折外" if used_oof and not used_live else ("DINOv2实推" if used_live and not used_oof else "DINOv2混合")
    return correct / len(labels), tag


def endpoint(url=None):
    return (url or os.environ.get("SPORT_MODEL_EVAL_URL") or DEFAULT_URL).strip()


def report(*, model, screen_accuracy, box_accuracy, train_images, test_images,
           note="", url=None, timeout=8):
    """POST one result. Returns the saved row on success, None on any failure."""
    payload = {
        "model": str(model)[:120],
        "screen_accuracy": float(screen_accuracy),
        "box_accuracy": float(box_accuracy),
        "train_images": int(train_images),
        "test_images": int(test_images),
        "note": str(note)[:300],
    }
    target = endpoint(url)
    try:
        request = Request(target, data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                          headers={"Content-Type": "application/json"}, method="POST")
        with urlopen(request, timeout=timeout) as response:
            saved = json.loads(response.read().decode("utf-8"))
        print(f"[eval_hook] 已上报 {payload['model']} → {saved.get('created_at', '')}", flush=True)
        return saved
    except (URLError, HTTPError, OSError, ValueError) as error:
        print(f"[eval_hook] 上报失败（不影响训练）：{error}", file=sys.stderr, flush=True)
        return None


def film_accuracy(predictions, labels, threshold):
    """Whole-film classification accuracy using YOLO as the detector.

    predictions: {filename: [{x1,y1,x2,y2,score}, ...]}
    labels:      {filename: [box, ...]}   (empty list = negative film)
    A film is flagged positive when at least one predicted box has score >= threshold.
    """
    if not labels:
        return 0.0
    correct = 0
    for name, targets in labels.items():
        boxes = predictions.get(name, [])
        flagged = any(float(box.get("score", 0)) >= threshold for box in boxes)
        correct += int(flagged == bool(targets))
    return correct / len(labels)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model", required=True, help="模型名（显示在当前模型处）")
    parser.add_argument("--screen-accuracy", required=True, type=float, help="判断是否病变正确率，0~1")
    parser.add_argument("--box-accuracy", required=True, type=float, help="框选部位正确率，0~1")
    parser.add_argument("--train-images", required=True, type=int, help="训练集图片数量")
    parser.add_argument("--test-images", required=True, type=int, help="测试集图片数量")
    parser.add_argument("--note", default="", help="可选，短备注（≤300 字符）")
    parser.add_argument("--url", default=None, help="默认 SPORT_MODEL_EVAL_URL 或 ECS 地址")
    args = parser.parse_args(argv)
    for name, value in (("screen-accuracy", args.screen_accuracy), ("box-accuracy", args.box_accuracy)):
        if not 0 <= value <= 1:
            parser.error(f"--{name} 必须在 0~1 之间（小数，不是百分数）")
    saved = report(model=args.model, screen_accuracy=args.screen_accuracy,
                   box_accuracy=args.box_accuracy, train_images=args.train_images,
                   test_images=args.test_images, note=args.note, url=args.url)
    return 0 if saved is not None else 1


if __name__ == "__main__":
    raise SystemExit(main())
