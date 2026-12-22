"""Train a YOLO detector on corrected labels and export per-image predictions."""
import argparse
import hashlib
import json
import os
import sys
from pathlib import Path
from time import monotonic


ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))   # allow `python training/scripts/...` to import training.eval_hook
WORK = ROOT / "work/model-comparison"
EVAL_CUTOFF = .20  # the threshold registered for the deployed V2/V3 locators


def report_training_result(args, output, dataset_root, config):
    """POST the four dashboard metrics from the predictions just written."""
    if args.no_report:
        return
    try:
        from training.eval_hook import film_accuracy, report, workbench_screen_accuracy
        from training.scripts.compare_detectors import counts, truth

        labels = {split: truth(split, dataset_root) for split in ("val", "test")}
        predicted = {split: json.loads((output / f"{split}_predictions.json").read_text(encoding="utf-8"))
                     for split in labels}
        tally = counts(predicted["test"], labels["test"], EVAL_CUTOFF)
        predicted_boxes = tally["tp"] + tally["fp"]
        targets = tally["tp"] + tally["fn"]
        box_accuracy = tally["tp"] / predicted_boxes if predicted_boxes else 0.0
        yolo_film_acc = film_accuracy(predicted["test"], labels["test"], EVAL_CUTOFF)
        try:
            screen_acc, screen_tag = workbench_screen_accuracy(labels["test"], dataset_root / config["test"])
        except Exception:
            screen_acc, screen_tag = yolo_film_acc, "仅YOLO框"
        train_images = sum(1 for path in (dataset_root / config["train"]).iterdir()
                           if path.suffix.lower() in {".jpg", ".jpeg", ".png"})
        note = (f"筛查:{screen_tag} · 阈值 {EVAL_CUTOFF:.2f} IoU≥0.50 · "
                f"命中{tally['tp']}/{predicted_boxes}框(召回{tally['tp']}/{targets}) · "
                f"仅YOLO整片{yolo_film_acc*100:.1f}% · {args.epochs} epochs")
        report(model=args.eval_name or output.name,
               screen_accuracy=screen_acc,
               box_accuracy=box_accuracy, train_images=train_images,
               test_images=len(labels["test"]),
               note=note)
    except Exception as error:  # A dashboard hook must never fail a successful training.
        print(f"[eval_hook] 计算/上报评测指标失败（不影响训练）：{error}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, default=WORK / "dataset/data.yaml")
    parser.add_argument("--weights", type=Path, default=WORK / "pretrained/yolo11s.pt")
    parser.add_argument("--wrist-checkpoint", type=Path, help="Use the pinned GRAZPEDWRI weights with official YOLO26s")
    parser.add_argument("--output", type=Path, default=WORK / "yolo")
    parser.add_argument("--device", default="mps")
    parser.add_argument("--epochs", default=12, type=int)
    parser.add_argument("--batch", default=4, type=int)
    parser.add_argument("--imgsz", default=640, type=int, help="Square training and inference size, in pixels")
    parser.add_argument("--optimizer-profile", choices=("baseline", "fetlock-box"), default="baseline")
    parser.add_argument("--eval-name", help="看板上显示的模型名称（默认 --output 目录名）")
    parser.add_argument("--no-report", action="store_true", help="训练完不向 /evaluation 看板上报")
    args = parser.parse_args()
    output = args.output.resolve()
    data = args.data.resolve(strict=True)
    weights = args.weights.resolve(strict=True)
    output.mkdir(parents=True, exist_ok=True)
    if (output / "fit").exists():
        parser.error("训练结果目录已存在，请指定新的 --output，避免覆盖")
    os.environ.setdefault("YOLO_CONFIG_DIR", str(output / "config"))
    os.environ.setdefault("MPLCONFIGDIR", str(output / "matplotlib"))
    os.environ.setdefault("YOLO_OFFLINE", "true")
    os.environ.setdefault("OMP_NUM_THREADS", "2")
    os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

    import torch
    import ultralytics
    from ultralytics import YOLO
    from ultralytics.utils import YAML

    config = YAML.load(str(data))
    dataset_root = Path(config["path"])
    if not dataset_root.is_absolute():
        dataset_root = data.parent / dataset_root
    torch.set_num_threads(2)
    initial_hash = hashlib.sha256(weights.read_bytes()).hexdigest()
    if args.wrist_checkpoint:
        from wrist_initialization import COCO_SHA256, initialize_from_wrist
        if initial_hash != COCO_SHA256:
            parser.error("腕片迁移实验必须使用指定的官方 YOLO26s COCO 权重作为结构模板")
    model = YOLO(str(weights))
    if len(model.names) != 80:
        raise ValueError("本实验要求 COCO 80 类检测初始权重；不能使用训练过的马片单类权重")
    transfer = None
    if args.wrist_checkpoint:
        transfer = initialize_from_wrist(model.model, args.wrist_checkpoint.resolve(strict=True))
    trainer = None
    if args.optimizer_profile == "fetlock-box":
        from fetlock_optimizer import FetlockBoxTrainer
        trainer = FetlockBoxTrainer
    started = monotonic()
    model.train(
        trainer=trainer, data=str(data), device=args.device, project=str(output), name="fit",
        epochs=args.epochs, patience=0, batch=args.batch, imgsz=args.imgsz, seed=42,
        workers=0, amp=False, cache=False, plots=False, freeze=10,
        optimizer="AdamW", lr0=0.001, lrf=0.1, warmup_epochs=1, nbs=8,
        mosaic=0.0, close_mosaic=0, fliplr=0.0, flipud=0.0,
        hsv_h=0.0, hsv_s=0.0, hsv_v=0.0, translate=0.02, scale=0.05,
    )
    elapsed = monotonic() - started
    checkpoint = output / "fit/weights/last.pt"
    detector = YOLO(str(checkpoint))
    counts = {}
    for split in ("val", "test"):
        folder = dataset_root / config[split]
        files = sorted(path for path in folder.iterdir() if path.suffix.lower() in {".jpg", ".jpeg", ".png"})
        predictions = {}
        for file in files:
            result, = detector.predict(
                source=str(file), imgsz=args.imgsz, conf=0.01, iou=0.7, device=args.device,
                rect=False, max_det=300, verbose=False, save=False,
            )
            predictions[file.name] = [
                dict(zip(("x1", "y1", "x2", "y2"), box)) | {"score": score}
                for box, score in zip(result.boxes.xyxy.cpu().tolist(), result.boxes.conf.cpu().tolist())
            ]
        (output / f"{split}_predictions.json").write_text(json.dumps(predictions, ensure_ascii=False), encoding="utf-8")
        counts[split] = len(predictions)
    metadata = {"initial_weights": weights.name, "initial_sha256": initial_hash,
                "checkpoint": "fit/weights/last.pt", "epochs": args.epochs, "batch": args.batch, "seed": 42,
                "imgsz": args.imgsz, "optimizer_profile": args.optimizer_profile,
                "training_seconds": elapsed, "image_counts": counts,
                "torch": str(torch.__version__), "ultralytics": ultralytics.__version__, "device": args.device}
    if transfer:
        metadata["wrist_initialization"] = transfer
    (output / "run.json").write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    report_training_result(args, output, dataset_root, config)


if __name__ == "__main__":
    main()
