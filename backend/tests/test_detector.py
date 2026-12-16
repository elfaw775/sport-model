from pathlib import Path

import numpy as np
from PIL import Image

from backend import detector


def test_decode_suppresses_duplicate_and_restores_non_square_coordinates():
    output = np.array([[[320, 320, 200], [320, 320, 320], [160, 160, 30],
                        [80, 80, 30], [0.9, 0.8, 0.10]]], dtype=np.float32)
    result = detector._decode(output, 2, 0, 160, 320, 160)
    assert len(result) == 1
    assert [result[0][axis] for axis in ("x1", "y1", "x2", "y2")] == [120, 60, 200, 100]


def test_v2_removes_overlapping_neighbors_but_keeps_the_boundary_and_distant_findings():
    # Same-sized boxes at dx=15/20 give overlaps .60/.50. Greedy suppression
    # compares with retained boxes only. The low-score fourth box is ignored.
    raw = np.array([[[40,55,60,130,180],[40]*5,[60]*5,[60]*5,[.9,.8,.7,.1,.6]]], dtype=np.float32)
    kept = detector._decode(raw, 1, 0, 0, 210, 100)
    assert [b["x1"] for b in kept] == [10,30,150]
    assert [b["x1"] for b in detector._decode(raw, 1, 0, 0, 210, 100, nms_iou=.7)] == [10,25,150]
    assert detector.V2["nms_iou"] == .50 and detector.DETECTORS["v3"]["nms_iou"] == .70


def test_v2_published_operating_point_on_corrected_labels(tmp_path):
    from training.data.prepare_20261212 import prepare
    from training.scripts.compare_detectors import counts, truth

    prepare("sporthorse_v3", tmp_path, set())
    root = tmp_path / "sporthorse_v3"
    for split, expected in [("val", (5, 3, 7)), ("test", (3, 1, 9))]:
        labels = truth(split, root)
        predictions = {}
        for name in labels:
            with Image.open(root / "images" / split / name) as image:
                predictions[name] = detector.detect(image)
        assert counts(predictions, labels, .2) == dict(zip(("tp", "fp", "fn"), expected))


def test_released_onnx_matches_reference_pt_predictions_on_all_evaluation_films():
    import json
    from zipfile import ZipFile

    root = Path(__file__).resolve().parents[2] / "training"
    assert detector.THRESHOLD == .20
    archive = root / "results/comparison-2026-11-18/predictions.zip"
    if not archive.exists():
        # Sparse Pages worktrees omit training/results. Read the exact tracked fixture in memory.
        from io import BytesIO
        import subprocess
        archive = BytesIO(subprocess.check_output(
            ["git", "cat-file", "blob", f"HEAD:{archive.relative_to(root.parent)}"], cwd=root.parent))
    with ZipFile(archive) as reference:
        for split, count in (("val", 13), ("test", 12)):
            predictions = json.loads(reference.read(f"yolo/{split}_predictions.json"))
            assert len(predictions) == count
            for name, all_boxes in predictions.items():
                expected = [box for box in all_boxes if box["score"] >= .20]
                with Image.open(root / "data/sporthorse_v2/images" / split / name) as image:
                    # The archived raw PT reference used the original NMS of 0.70.
                    tensor, scale, left, top = detector._prepare(image)
                    session = detector.verified_session(detector.WEIGHTS, detector.WEIGHTS_SHA256)
                    raw, = session.run(None, {session.get_inputs()[0].name: tensor})
                    actual = detector._decode(raw, scale, left, top, *image.size, nms_iou=.70)
                assert len(actual) == len(expected), name
                for box, target in zip(actual, expected):
                    assert abs(box["score"] - target["score"]) < 1e-4, name
                    for key in ("x1", "y1", "x2", "y2"):
                        assert abs(box[key] - target[key]) < .1, name


def test_experimental_locator_matches_public_reports_without_changing_default():
    import hashlib
    import json
    from PIL import ImageOps
    from backend.demo_library import demo_library
    from backend.onnx_models import verified_session

    root = Path(__file__).resolve().parents[2]
    spec = detector.DETECTORS["v3"]
    session = verified_session(detector.WEIGHTS.with_name(spec["filename"]), spec["sha256"])
    assert session.get_inputs()[0].shape == [1, 3, 640, 640]
    assert session.get_outputs()[0].shape == [1, 5, 8400]
    assert session.get_modelmeta().custom_metadata_map["names"] == "{0: 'lesion'}"
    _, files = demo_library(root / "training/data/sporthorse_v2")
    base, preview = [json.loads((root / "frontend/static" / name).read_text()) for name in
                     ("example-reports.json", "example-reports-v3.json")]
    assert [r["id"] for r in preview] == ["18", "75"]
    assert [len(r["detections"]) for r in preview] == [2, 0]
    for before, after in zip(base, preview, strict=True):
        assert before["model"] == detector.MODEL_ID != after["model"]
        assert after == dict(before, model=spec["model_id"], nms_iou=spec["nms_iou"], detections=after["detections"])
        source = files[after["public_filename"]]
        assert hashlib.sha256(source.read_bytes()).hexdigest() == after["image_sha256"]
        with Image.open(source) as image:
            actual = detector.detect(ImageOps.exif_transpose(image), key="v3")
        assert len(actual) == len(after["detections"])
        for box, expected in zip(actual, after["detections"]):
            np.testing.assert_allclose([box[k] for k in expected], list(expected.values()), rtol=1e-5, atol=1e-6)
