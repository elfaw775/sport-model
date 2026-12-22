"""Replay the December 2026 evaluation from the repo root (backend requirements only).

python scripts/evaluate_models.py
Writes aggregate JSON to stdout. No training, threshold selection or persistent extracts.
"""
import argparse
import csv
import json
import math
import sys
import tempfile
from collections import Counter
from contextlib import redirect_stdout
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from backend import detector, screening
from backend.models.registry import DETECTORS
from training.data.prepare_20261212 import SHA256, manifest, prepare
from training.scripts.compare_detectors import counts, match_boxes, truth

OOF = ROOT / "image-study/published/cv84/three-model-oof.csv"


def ratio(num, den):
    return num / den if den else None


def wilson(hits, total):
    """Descriptive 95% film-level interval. Does not account for shared horses or CV fits."""
    if not total:
        return None
    z = 1.959963984540054
    p = hits / total
    center = hits + z*z / 2
    half = z * math.sqrt(hits * (1 - p) + z*z / 4)
    return [max(0., (center - half) / (total + z*z)), min(1., (center + half) / (total + z*z))]


def film_metrics(pairs):
    tally = Counter(pairs)
    tp, fn, fp, tn = [tally[y, p] for y, p in ((1, 1), (1, 0), (0, 1), (0, 0))]
    pos, neg = tp + fn, tn + fp
    if pos + neg != tally.total() or pos + neg == 0:
        raise ValueError("Expected non-empty binary film decisions")
    # A positives-only sample allows sensitivity estimation, but no mixed-cohort metrics.
    both = bool(pos and neg)
    return dict(n=pos + neg, tp=tp, fn=fn, tn=tn, fp=fp,
                sensitivity=ratio(tp, pos), sensitivity_ci95=wilson(tp, pos),
                specificity=ratio(tn, neg), specificity_ci95=wilson(tn, neg),
                false_positive_rate=ratio(fp, neg), false_positive_rate_ci95=wilson(fp, neg),
                accuracy=(tp + tn) / (pos + neg) if both else None,
                balanced_accuracy=(tp / pos + tn / neg) / 2 if both else None,
                precision=ratio(tp, tp + fp) if both else None,
                f1=ratio(2 * tp, 2 * tp + fp + fn) if both else None)


def ranking(pairs):
    """ROC AUC with half ties and step-wise AP at distinct scores within ONE fold."""
    pos = [s for y, s in pairs if y]
    neg = [s for y, s in pairs if not y]
    if not pos or not neg:
        raise ValueError("Each fold needs both classes")
    auc = sum((p > n) + .5 * (p == n) for p in pos for n in neg) / (len(pos) * len(neg))
    # Each positive contributes one recall increment at its tied group's precision.
    ap = sum(sum(s >= p for s in pos) / sum(s >= p for _, s in pairs) for p in pos) / len(pos)
    return auc, ap


def historical_folds(old, path=OOF):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.DictReader(stream))
    if len(rows) != len(old) or {r["image"] for r in rows} != old.keys():
        raise ValueError("Expected one out-of-fold decision per historical film")
    report = {}
    for method in ("dino", "original", "retrained"):
        decisions, folds, cutoffs = [], {}, {}
        for row in rows:
            fold, label = int(row["fold"]), int(row["label"])
            score, threshold = float(row[method + "_score"]), float(row[method + "_threshold"])
            if ((row["historical_split"], label) != old[row["image"]] or
                    not math.isfinite(score) or not math.isfinite(threshold) or
                    cutoffs.setdefault(fold, threshold) != threshold or
                    int(row[method]) != (score >= threshold)):
                raise ValueError(f"Inconsistent fold/label/threshold for {method}")
            decisions.append((label, score >= threshold))
            folds.setdefault(fold, []).append((label, score))
        if set(folds) != {1, 2, 3, 4, 5}:
            raise ValueError("Expected five outer folds")
        # A score of 0.5 need not have the same meaning in two different models.
        auc, ap = zip(*(ranking(group) for group in folds.values()))
        report[method] = dict(film_metrics(decisions), mean_fold_roc_auc=sum(auc)/len(auc),
                              mean_fold_average_precision=sum(ap)/len(ap))
    return report


def localization(predictions, labels, threshold):
    if not labels or predictions.keys() != labels.keys():
        raise ValueError("Expected one prediction list per annotated film")
    total = Counter()
    hit_films = positive_with_boxes = negative_with_boxes = positives = 0
    for name, targets in labels.items():
        boxes = [box for box in predictions[name] if box["score"] >= threshold]
        # Match in descending confidence, one prediction per target, IoU >= 0.5.
        matched = counts({name: boxes}, {name: targets}, threshold)
        total.update(matched)
        hit_films += matched["tp"] > 0
        positives += bool(targets)
        positive_with_boxes += bool(targets and boxes)
        negative_with_boxes += not targets and bool(boxes)
    tp, fp, fn = (total[key] for key in ("tp", "fp", "fn"))
    return dict(films=len(labels), positive_films=positives, positive_films_with_any_box=positive_with_boxes,
                positive_films_with_match=hit_films, negative_films_with_any_box=negative_with_boxes,
                targets=tp + fn, tp=tp, fp=fp, fn=fn, box_precision=ratio(tp, tp + fp),
                box_recall=ratio(tp, tp + fn), false_boxes_per_film=fp / len(labels))


def locate(root, split, labels, key):
    results = {}
    for filename in labels:
        with Image.open(root / "images" / split / filename) as image:
            results[filename] = detector.detect(ImageOps.exif_transpose(image), key=key)
    return localization(results, labels, DETECTORS[key]["threshold"])


def evaluate(folder):
    # Fresh temporary extracts prevent local label edits or stale predictions affecting scores.
    hashes = set()
    with redirect_stdout(sys.stderr):
        for dataset in SHA256:
            prepare(dataset, folder, hashes)
    root = folder / "sporthorse_v3"
    source = manifest(root / "source_manifest.tsv")
    old = {Path(r["file"]).stem: (r["file"].split("/")[1], int(r["status"] == "v2_positive"))
           for r in source if r["status"] in {"v2_positive", "v2_negative"}}
    fresh = [Path(r["file"]).name for r in source if r["status"] == "reviewed_fracture"]
    train = truth("train", root)
    if len(old) != 84 or len(fresh) != 69 or sum(len(train[k]) for k in fresh) != 76:
        raise ValueError("Unexpected December cohorts")
    report = {
        "scope": "Film counts, not independent horses. Wilson 95% intervals are descriptive only.",
        "archive_sha256": SHA256,
        "historical_five_fold_decisions": {
            "source": OOF.relative_to(ROOT).as_posix(),
            "scope": "Fold fits and calibration. These are NOT the deployed refit84 or V3 detectors.",
            **historical_folds(old),
        },
        "historical_localization": {
            "scope": "Reused val/test sets. Fixed registered thresholds, one-to-one IoU >= 0.50.",
            "models": {key: {field: DETECTORS[key][field] for field in ("sha256", "threshold", "model_id", "nms_iou")}
                       for key in ("v2", "v3")},
        },
    }
    for split in ("val", "test"):
        labels = truth(split, root)
        report["historical_localization"][split] = {key: locate(root, split, labels, key) for key in ("v2", "v3")}

    # These 69 reviewed positives were added to V3 training and cannot test V3.
    fresh_labels = {name: train[name] for name in fresh}
    if not all(fresh_labels.values()):
        raise ValueError("Expected confirmed positives only")
    v2 = locate(root, "train", fresh_labels, "v2")
    decisions = []
    for name in fresh:
        with Image.open(root / "images/train" / name) as image:
            result = screening.classify(image)
        decisions.append((1, result["predicted_positive"]))
    report["december_additions"] = {
        "scope": "Positives only. V3 trained on these. No estimate of specificity or population accuracy.",
        "screen": dict(film_metrics(decisions), model=result["model"], threshold=result["threshold"]),
        "v2_localization": v2,
    }
    wrist = manifest(folder / "carpus_v1_confirmed/source_manifest.tsv")
    pool = Counter(r["status"] for r in wrist)
    report["carpus"] = {
        "scope": "No deployed model. Constant-negative baseline only. 'other' is excluded.",
        "counts": pool,
        "always_negative": film_metrics((int(r["status"] == "new_bone_formation"), 0)
                                        for r in wrist if r["status"] != "other"),
    }
    return report


def compare_nms(folder):
    """Replay identical raw V2 tensors. Preserve target IDs to expose any traded hits."""
    from training.retrain.data import load

    with redirect_stdout(sys.stderr):
        films = load(folder)
    session = detector.verified_session(detector.WEIGHTS, detector.WEIGHTS_SHA256)
    groups = {}
    for film in films:
        group = "additions" if film.source == "new" else film.path.parent.name
        if group == "train":
            continue
        summary = groups.setdefault(group, dict(before=Counter(), after=Counter(), lost=[], gained=[]))
        with Image.open(film.path) as image:
            tensor, scale, left, top = detector._prepare(image)
            raw, = session.run(None, {session.get_inputs()[0].name: tensor})
            missed = {}
            for name, nms in (("before", .70), ("after", detector.V2["nms_iou"])):
                boxes = detector._decode(raw, scale, left, top, *image.size, nms_iou=nms)
                remaining, fp, duplicate = match_boxes(boxes, film.boxes, detector.THRESHOLD)
                missed[name] = set(remaining)
                summary[name].update(films=1, tp=len(film.boxes)-len(remaining), fp=fp,
                                     duplicate_fp=duplicate, fn=len(remaining))
            for key, ids in (("lost", missed["after"]-missed["before"]),
                             ("gained", missed["before"]-missed["after"])):
                summary[key].extend([film.key, i] for i in sorted(ids))
    return dict(sha256=detector.WEIGHTS_SHA256, threshold=detector.THRESHOLD,
                before_nms=.70, after_nms=detector.V2["nms_iou"], groups=groups)


def dashboard_payload(report):
    """Build the four /evaluation dashboard metrics for the live deployed V2 workbench."""
    dino = report["historical_five_fold_decisions"]["dino"]
    v2_meta = report["historical_localization"]["models"]["v2"]
    v2_test = report["historical_localization"]["test"]["v2"]
    pred_boxes = v2_test["tp"] + v2_test["fp"]
    return {
        "model": "DINOv2-Small + YOLO11s-V2（线上现役）",
        "screen_accuracy": round(dino["accuracy"], 4),
        "box_accuracy": round(v2_test["box_precision"] or 0.0, 4),
        "train_images": 59,
        "test_images": v2_test["films"],
        "note": (f"DINOv2 84片五折折外 AUC {dino['mean_fold_roc_auc']:.3f} · "
                 f"V2定位 阈值{v2_meta['threshold']:.2f} NMS{v2_meta['nms_iou']:.2f} "
                 f"命中{v2_test['tp']}/{pred_boxes}框(召回{v2_test['tp']}/{v2_test['targets']})"),
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--compare-nms", action="store_true", help="Compare V2 before/after suppression")
    parser.add_argument("--report", action="store_true", help="POST deployed workbench metrics to /evaluation")
    parser.add_argument("--eval-url", default=None, help="Override /api/model-evals endpoint when using --report")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        result = compare_nms(Path(tmp)) if args.compare_nms else evaluate(Path(tmp))
        print(json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2))
        if args.report and not args.compare_nms:
            from training.eval_hook import report as post_eval

            post_eval(**dashboard_payload(result), url=args.eval_url)
