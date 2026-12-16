"""Train matched YOLO11s runs from the same public COCO initialization."""
from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from urllib.request import urlopen

from PIL import Image

from .data import ROOT

INITIAL = ROOT / "work/model-comparison/pretrained/yolo11s.pt"
URL = "https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11s.pt"
INITIAL_SHA = "85a76fe86dd8afe384648546b56a7a78580c7cb7b404fc595f97969322d502d5"
NMS_IOU = .50


def initial_weights(fetch=False):
    def verify(path):
        if sha256(path.read_bytes()).hexdigest() != INITIAL_SHA:
            raise ValueError(f"COCO checkpoint hash mismatch: {path}")

    if fetch and not INITIAL.exists():
        INITIAL.parent.mkdir(parents=True, exist_ok=True)
        with TemporaryDirectory(dir=INITIAL.parent) as temp:
            path = Path(temp) / INITIAL.name
            with urlopen(URL, timeout=120) as response, path.open("xb") as stream:
                shutil.copyfileobj(response, stream)
            verify(path)
            if not INITIAL.exists():
                path.rename(INITIAL)
    if not INITIAL.is_file():
        raise FileNotFoundError("Run python -m training.retrain prepare --fetch first")
    verify(INITIAL)
    return INITIAL


def stage(folder, train, val):
    """Materialize this fold only. ASCII filenames also avoid Windows path encoding issues."""
    for partition, films in (("train", train), ("val", val)):
        if not films:
            continue
        for kind in ("images", "labels"):
            (folder / kind / partition).mkdir(parents=True)
        for film in films:
            for kind, src in (("images", film.path), ("labels", film.label)):
                shutil.copyfile(src, folder / kind / partition / (film.key + src.suffix))
    # Ultralytics requires a val path even for a final refit. The refit trainer
    # below disables validation (including the normal last-epoch validation).
    config = dict(path=folder.resolve().as_posix(), train="images/train",
                  val="images/val" if val else "images/train", names=["lesion"])
    path = folder / "data.yaml"
    path.write_text(json.dumps(config, ensure_ascii=False), encoding="utf-8")
    return path


def fit(train, val, dest, seed, epochs, batch):
    os.environ["YOLO_CONFIG_DIR"] = str(dest / "config")
    os.environ["MPLCONFIGDIR"] = str(dest / "matplotlib")
    os.environ["YOLO_OFFLINE"] = "true"
    os.environ["YOLO_AUTOINSTALL"] = "false"
    from ultralytics import YOLO
    from ultralytics.models.yolo.detect import DetectionTrainer
    from ultralytics.utils.torch_utils import strip_optimizer

    class RefitTrainer(DetectionTrainer):
        def validate(self):
            return {}, 0.0

        def final_eval(self):
            strip_optimizer(self.last)

    model = YOLO(str(initial_weights()))
    with TemporaryDirectory(dir=dest) as temp:
        yaml = stage(Path(temp), train, val)
        model.train(
            trainer=None if val else RefitTrainer, val=bool(val), data=str(yaml), device=0,
            project=str(dest.resolve()), name="fit", exist_ok=False,
            epochs=epochs, patience=0, batch=batch, imgsz=640, seed=seed, deterministic=True,
            workers=0, amp=False, cache=False, plots=False, freeze=10, save=True,
            optimizer="AdamW", lr0=.001, lrf=.1, warmup_epochs=1, nbs=8,
            mosaic=0., close_mosaic=0, fliplr=0., flipud=0., hsv_h=0., hsv_s=0., hsv_v=0.,
            translate=.02, scale=.05,
        )
    last = dest / "fit/weights/last.pt"
    if not last.is_file() or model.trainer.device.type != "cuda" or model.trainer.epoch + 1 < epochs:
        raise RuntimeError("YOLO did not finish the requested CUDA run")
    return YOLO(str(last))


def predict(model, films):
    """Use the workbench letterbox, class filter and suppression, even for .pt checkpoints."""
    import torch
    from backend.detector import _prepare, _decode

    detector = model.model.to("cuda:0").float().eval()
    results = {}
    with torch.inference_mode():
        for film in films:
            with Image.open(film.path) as im:
                tensor, scales, left, top = _prepare(im)
                out = detector(torch.from_numpy(tensor).to("cuda:0"))
                raw = out[0] if isinstance(out, (tuple, list)) else out
                if tuple(raw.shape) != (1, 5, 8400) or not torch.isfinite(raw).all():
                    raise ValueError("Expected finite YOLO11s single-class raw outputs")
                results[film.key] = _decode(raw.cpu().numpy(), scales, left, top, *im.size,
                                             threshold=.01, nms_iou=NMS_IOU)
    return results


def export(model, dest, checks):
    """Check a local ONNX against .pt before accepting the candidate. Never publish here."""
    import numpy as np
    import onnxruntime as ort
    from backend.detector import _prepare, _decode

    expected = predict(model, checks)
    path = Path(model.export(format="onnx", imgsz=640, batch=1, opset=17, simplify=False,
                             dynamic=False, half=False, nms=False, device=0))
    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    for film in checks:
        with Image.open(film.path) as im:
            tensor, scales, left, top = _prepare(im)
            raw, = session.run(None, {session.get_inputs()[0].name: tensor})
            if raw.shape != (1, 5, 8400) or not np.isfinite(raw).all():
                raise ValueError("Unexpected ONNX output")
            actual = _decode(raw, scales, left, top, *im.size, threshold=.20, nms_iou=NMS_IOU)
        reference = [b for b in expected[film.key] if b["score"] >= .20]
        keys = ("x1", "y1", "x2", "y2", "score")
        for pred, target in zip(actual, reference, strict=True):
            if not np.allclose([pred[k] for k in keys], [target[k] for k in keys],
                               rtol=0, atol=[.25, .25, .25, .25, .001]):
                raise ValueError(f"ONNX box parity failed for {film.key}")
    path.rename(dest / "locator.onnx")
