"""Exploratory, image-level carpus ranking. No deployed weights or clinical cut-off.

Requires backend/requirements.txt and onnx==1.23.2. Run from the repository root:
    python training/scripts/evaluate_carpus_probe.py
The project team confirmed the 63 unboxed images in this exact archive as negative.
There are only five positives and no horse IDs. Folds separate files, not known horses.
"""
import csv
import hashlib
import io
import json
from pathlib import Path
import sys
from zipfile import ZipFile

import numpy as np
import onnx
import onnxruntime as ort
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from backend.models.registry import DINO_SHA256
from backend.screening import WEIGHTS, _prepare

ARCHIVE = ROOT / "training/data/carpus_v1.zip"
ARCHIVE_SHA = "d78580e7c96325e81043b69423d272ecd29f305edf025e937d818a49c1fe6c68"
OUT = ROOT / "work/carpus-probe"


def frozen_encoder():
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
        direction = x[train & (y == 1)].mean(0) - x[train & (y == 0)].mean(0)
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


def main():
    names, y, x = dataset()
    rng = np.random.default_rng(42)
    folds = np.empty(len(y), dtype=int)
    for label in (0, 1):
        indices = rng.permutation(np.flatnonzero(y == label))
        folds[indices] = np.arange(len(indices)) % 5
    OUT.mkdir(parents=True, exist_ok=True)
    result = {"scope": "Image-level only. No horse IDs, five positives, no independent test.",
              "method": "Frozen DINOv2 Small, nearest centroids, five folds, seed 42",
              "control": "Training-fold (positive count + 1) / (count + 2) by DP, LM/ML or oblique view"}
    for name, keep in [("all", np.ones(len(y), dtype=bool)), ("without_RH", np.char.find(names, "-RH-") < 0)]:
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
