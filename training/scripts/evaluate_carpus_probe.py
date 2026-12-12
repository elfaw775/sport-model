"""Exploratory, image-level carpus ranking. No deployed weights or clinical cut-off.

Requires backend/requirements.txt and onnx==1.23.2. Run from the repository root:
    python training/scripts/evaluate_carpus_probe.py
    python training/scripts/evaluate_carpus_probe.py --stability
The project team confirmed the 63 unboxed images in this exact archive as negative.
There are only five positives and no horse IDs. Folds separate files, not known horses.
"""
import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
import sys
from zipfile import ZipFile

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

ARCHIVE = ROOT / "training/data/carpus_v1.zip"
ARCHIVE_SHA = "d78580e7c96325e81043b69423d272ecd29f305edf025e937d818a49c1fe6c68"
OUT = ROOT / "work/carpus-probe"


def frozen_encoder():
    import onnx
    import onnxruntime as ort
    from backend.models.registry import DINO_SHA256
    from backend.screening import WEIGHTS

    raw = WEIGHTS.read_bytes()
    if hashlib.sha256(raw).hexdigest() != DINO_SHA256:
        raise ValueError("Unexpected encoder export")
    model = onnx.load_model_from_string(raw)
    graph = model.graph
    # Take the 768-D normalized CLS + pooled patches immediately before the
    # fetlock scaler in export_dino_screen.py. Remove that entire head before ORT.
    head = graph.node[-5:]
    if [n.op_type for n in head] != ["Sub", "Div", "MatMul", "Add", "Sigmoid"]:
        raise ValueError("Unexpected classification head")
    feature = head[0].input[0]
    del graph.node[-5:]
    del graph.output[:]
    graph.output.append(onnx.helper.make_tensor_value_info(feature, onnx.TensorProto.DOUBLE, [1, 768]))
    for tensor in list(graph.initializer):
        if tensor.name in {"mean", "scale", "coef", "intercept"}:
            graph.initializer.remove(tensor)
    onnx.checker.check_model(model)
    options = ort.SessionOptions()
    options.intra_op_num_threads = 3
    return ort.InferenceSession(model.SerializeToString(), options, providers=["CPUExecutionProvider"])


def dataset():
    from PIL import Image
    from backend.screening import _prepare

    if hashlib.sha256(ARCHIVE.read_bytes()).hexdigest() != ARCHIVE_SHA:
        raise ValueError("The negative confirmation only applies to the audited carpus_v1.zip")
    encoder = frozen_encoder()
    names, labels, values, hashes = [], [], [], set()
    with ZipFile(ARCHIVE) as z:
        rows = csv.DictReader(io.StringIO(z.read("carpus_v1/source_manifest.tsv").decode()), delimiter="\t")
        for row in sorted(rows, key=lambda r: r["file"]):
            if row["status"] == "other":
                continue  # 17-LF-DP has a separate finding.
            label = {"new_bone_formation": 1, "unlabeled": 0}[row["status"]]
            raw = z.read("carpus_v1/" + row["file"])
            digest = hashlib.sha256(raw).hexdigest()
            if digest in hashes or digest != row["sha256"]:
                raise ValueError(row["file"])
            hashes.add(digest)
            names.append(Path(row["file"]).name)
            labels.append(label)
            with Image.open(io.BytesIO(raw)) as image:
                values.append(encoder.run(None, {"pixel_values": _prepare(image)})[0][0])
    if len(names) != 68 or sum(labels) != 5 or not np.isfinite(values).all():
        raise ValueError("Unexpected study population or features")
    return np.array(names), np.array(labels), np.array(values)


def projection(name):
    code = Path(name).stem.split("-")[-1]
    return {"DP": "DP", "LM": "lateral", "ML": "lateral",
            "DLPMO": "oblique", "DMPLO": "oblique"}[code]


def stratified_folds(y, seed):
    rng = np.random.default_rng(seed)
    folds = np.empty(len(y), dtype=int)
    for label in (0, 1):
        indices = rng.permutation(np.flatnonzero(y == label))
        folds[indices] = np.arange(len(indices)) % 5
    return folds


def fit_direction(y, x, train):
    return x[train & (y == 1)].mean(0) - x[train & (y == 0)].mean(0)


def evaluate(names, y, x, folds, keep):
    # Each fold holds out one positive. Compare it only to negatives scored
    # by the same training fold, with 0.5 credit for ties.
    views = np.array([projection(n) for n in names])
    rows, aucs, ranks, view_aucs = [], [], [], []
    for fold in range(5):
        train, test = keep & (folds != fold), keep & (folds == fold)
        if y[train].sum() != 4 or y[test].sum() != 1:
            raise ValueError("Unbalanced positive split")
        # Fixed nearest-centroid linear score. No threshold or tuning on held-out data.
        direction = fit_direction(y, x, train)
        scores = x[test] @ direction
        # The control sees only view labels. Estimate P(positive | view) using
        # the training fold with one positive and one negative pseudocount.
        rates = {}
        for view in ("DP", "lateral", "oblique"):
            subset = y[train & (views == view)]
            rates[view] = (subset.sum() + 1) / (len(subset) + 2)
        control = np.array([rates[v] for v in views[test]])
        for values, metrics in ((scores, aucs), (control, view_aucs)):
            positive = values[y[test] == 1].item()
            negative = values[y[test] == 0]
            metrics.append(float(np.mean((positive > negative) + 0.5 * (positive == negative))))
        pos = scores[y[test] == 1].item()
        neg = scores[y[test] == 0]
        ranks.append([int((neg > pos).sum()) + 1, len(scores)])
        for name, label, score, rate in zip(names[test], y[test], scores, control):
            rows.append([fold + 1, name, int(label), float(score), projection(name), float(rate)])
    if len({r[1] for r in rows}) != int(keep.sum()):
        raise ValueError("Missing or repeated out-of-fold prediction")
    return {"positive": 5, "negative": len(rows) - 5, "fold_auc": aucs,
            "macro_auc": float(np.mean(aucs)), "positive_rank_and_fold_size": ranks,
            "view_only": {"fold_auc": view_aucs, "macro_auc": float(np.mean(view_aucs))}}, rows


def leave_pair_out(names, y, x):
    """Compare both held-out films under one model fitted without either film."""
    views = [projection(name) for name in names]
    positive, negative = np.flatnonzero(y == 1), np.flatnonzero(y == 0)
    if min(len(positive), len(negative)) < 2:
        raise ValueError("Each training fold must contain both classes")
    all_pairs, matched = [], []
    for i in positive:
        for j in negative:
            train = np.ones(len(y), dtype=bool)
            train[[i, j]] = False
            direction = fit_direction(y, x, train)
            p, n = x[[i, j]] @ direction
            credit = 0.5 if p == n else float(p > n)
            all_pairs.append(credit)
            if views[i] == views[j]:
                matched.append(credit)

    def report(scores):
        return {"pairs": len(scores), "wins": scores.count(1), "ties": scores.count(0.5),
                "auc": float(np.mean(scores)) if scores else None}

    return {"all": report(all_pairs), "same_view": report(matched)}


def stability(names, y, x, keep, repeats=500):
    """Use identical folds for both scorers, including the repeated RH sensitivity check."""
    aucs, controls = [], []
    for seed in range(repeats):
        # Split first so dropping RH films does not alter other assignments.
        result, _ = evaluate(names, y, x, stratified_folds(y, seed), keep)
        aucs.append(result["macro_auc"])
        controls.append(result["view_only"]["macro_auc"])
    delta = np.asarray(aucs) - controls

    def describe(values):
        return {"mean": float(np.mean(values)), "p05": float(np.percentile(values, 5)),
                "p95": float(np.percentile(values, 95))}

    return {
        "positive": int(y[keep].sum()), "negative": int((y[keep] == 0).sum()),
        "repeated_five_fold": {
            "runs": repeats, "first_seed": 0, "last_seed": repeats - 1,
            "macro_auc": describe(aucs), "view_only_macro_auc": describe(controls),
            "paired_difference": describe(delta), "wins_over_view_only": int((delta > 1e-12).sum()),
        },
        "leave_pair_out": leave_pair_out(names[keep], y[keep], x[keep]),
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--stability", action="store_true",
                        help="Run repeated five-fold and leave-pair-out checks in a separate stability.json")
    args = parser.parse_args(argv)
    names, y, x = dataset()
    cohorts = [("all", np.ones(len(y), dtype=bool)), ("without_RH", np.char.find(names, "-RH-") < 0)]
    OUT.mkdir(parents=True, exist_ok=True)
    if args.stability:
        result = {
            "scope": ("Image-level ranking on the same five positive films without horse IDs. "
                      "Folds and pairs reuse films. Percentiles describe split sensitivity, "
                      "not confidence intervals or independent validation."),
            "method": ("Frozen DINOv2 Small, training-only nearest centroids. Compare mean within-fold "
                       "AUC with training-fold view prevalence under identical splits. For each "
                       "positive-negative pair, refit without both films and give half credit for a tie."),
            "archive_sha256": ARCHIVE_SHA,
        }
        for name, keep in cohorts:
            result[name] = stability(names, y, x, keep)
        summary = json.dumps(result, indent=2, allow_nan=False)
        (OUT / "stability.json").write_text(summary + "\n", encoding="utf-8")
        print(summary)
        return

    folds = stratified_folds(y, 42)
    result = {"scope": "Image-level only. No horse IDs, five positives, no independent test.",
              "method": "Frozen DINOv2 Small, nearest centroids, five folds, seed 42",
              "control": "Training-fold (positive count + 1) / (count + 2) by DP, LM/ML or oblique view"}
    for name, keep in cohorts:
        result[name], rows = evaluate(names, y, x, folds, keep)
        with (OUT / f"{name}.csv").open("w", newline="", encoding="utf-8") as f:
            writer = csv.writer(f)
            writer.writerow(["fold", "filename", "target", "ranking_score", "view", "view_only_score"])
            writer.writerows(rows)
    summary = json.dumps(result, indent=2)
    (OUT / "summary.json").write_text(summary + "\n", encoding="utf-8")
    print(summary)


if __name__ == "__main__":
    main()
