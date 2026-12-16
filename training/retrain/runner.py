"""Two matched training arms. Store and verify each completed fold before resuming."""
import gc
from hashlib import sha256
from importlib.metadata import version
import json
from pathlib import Path
import statistics
from tempfile import mkdtemp
from time import monotonic

from backend.models.registry import DINO_SHA256
from training.data.prepare_20261212 import SHA256
from . import data, dino, metrics, yolo


SEEDS = (42, 43, 44)
ARMS = ("baseline", "expanded")


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def save(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def check_cuda(family):
    import torch
    if not torch.cuda.is_available() or not torch.version.cuda:
        raise RuntimeError("CUDA is required. Check nvidia-smi and the CUDA builds of torch and torchvision.")
    torch.backends.cuda.matmul.allow_tf32 = False
    torch.backends.cudnn.allow_tf32 = False
    print("Using CUDA", torch.version.cuda, torch.cuda.get_device_name(0), flush=True)
    if family == "dino":
        import onnxruntime as ort
        if "CUDAExecutionProvider" not in ort.get_available_providers():
            raise RuntimeError("DINO requires onnxruntime-gpu. Do not mix CPU and GPU wheels.")
    else:
        from torchvision.ops import nms
        nms(torch.tensor([[0.,0.,1.,1.]], device="cuda:0"), torch.ones(1, device="cuda:0"), .5)
        yolo.initial_weights()
    return dict(gpu=torch.cuda.get_device_name(0), cuda=torch.version.cuda, torch=str(torch.__version__),
                packages={p:version(p) for p in ("onnxruntime-gpu","onnx","ultralytics","numpy","Pillow","torchvision")})


def settings(family, batch, environment):
    paths = [*data.HERE.glob("*.py"), data.FOLDS, data.HERE / "requirements.txt",
             data.HERE.parent / "scripts/compare_detectors.py", data.HERE.parent / "scripts/dino_encoder.py",
             data.ROOT / "backend/detector.py", data.ROOT / "backend/screening.py"]
    # Git on Windows may have converted text file line endings.
    code = sha256(b"".join(p.read_bytes().replace(b"\r\n", b"\n") for p in sorted(paths))).hexdigest()
    return dict(family=family, batch=batch if family == "yolo" else None, code=code,
                archive=SHA256[data.ARCHIVE], init=yolo.INITIAL_SHA if family == "yolo" else DINO_SHA256,
                environment=environment)


def completed(folder, expected):
    marker = folder / "complete.json"
    if not marker.exists():
        return None
    saved = json.loads(marker.read_bytes())
    if saved["config"] != expected:
        raise ValueError(f"Settings changed in {folder}. Use a new --tag to keep the prior results.")
    for name, sha in saved["files"].items():
        if digest(folder / name) != sha:
            raise ValueError(f"Result changed: {folder / name}. Use a clean --tag.")
    return json.loads((folder / saved["report"]).read_bytes())


def finish(folder, dest, config, result, paths):
    report = dest / "result.json"
    save(report, result)
    files = {p.relative_to(folder).as_posix():digest(p) for p in [report, *paths]}
    save(dest / "marker.json", dict(config=config, report=report.relative_to(folder).as_posix(), files=files))
    (dest / "marker.json").replace(folder / "complete.json")


def trial(folder, config, films, features, arm, fold, seed, stage, threshold=None):
    family = config["family"]
    if stage == "refit":
        train, val, held = films, [], []
    else:
        train, val, held = data.split(films, fold, arm)
        if stage == "smoke":
            held = []
    epochs = 1 if stage == "smoke" else 12
    params = dict(config, stage=stage, arm=arm, fold=fold, seed=seed, refit_threshold=threshold,
                  epochs=epochs if family == "yolo" else None)
    params.update(train=[x.key for x in train], val=[x.key for x in val], held=[x.key for x in held])
    prior = completed(folder, params)
    if prior is not None:
        print("Verified, skipping", folder, flush=True)
        return prior
    folder.mkdir(parents=True, exist_ok=True)
    # Interrupted attempts are preserved separately. Only a complete, hashed result is reused.
    dest = Path(mkdtemp(prefix="run-", dir=folder))
    print(f"{family} {stage} {arm}, seed {seed}, fold {fold}, films {len(train)}/{len(val)}/{len(held)}", flush=True)
    started = monotonic()
    if family == "dino":
        model = dino.fit(train, features, dest)
        files = [dest / "head.npz"]

        def predict(items):
            return dino.predict(model, items, features)
    else:
        model = yolo.fit(train, val, dest, seed, epochs, config["batch"])
        files = [dest / "fit/weights/last.pt"]

        def predict(items):
            return yolo.predict(model, items)

    result = dict(family=family, stage=stage, arm=arm, fold=fold, seed=seed,
                  checkpoint=files[0].relative_to(folder).as_posix(), train_size=len(train))
    if stage in ("refit", "smoke"):
        pool = films if stage == "refit" else val
        checks = [next(f for f in pool if f.source == cohort) for cohort in ("negative","old","new")]
        if family == "dino":
            dino.export(model, dest, checks, features)
            files.append(dest / "screening.onnx")
        else:
            yolo.export(model, dest, checks)
            files.append(dest / "locator.onnx")
        result.update(onnx=files[-1].relative_to(folder).as_posix(), sha256=digest(files[-1]))
    if stage == "refit":
        result.update(cutoff=threshold, scope="Candidate only, fit on all films. No evaluation on training data.")
    else:
        validation = predict(val)
        cutoff = metrics.calibrate(family, val, validation)
        result.update(validation=validation, cutoff=cutoff, validation_metrics=metrics.measure(family, val, validation, cutoff))
        if held:
            # Only request test predictions after validation has fixed the cutoff.
            save(dest / "calibration.json", dict(cutoff=cutoff, validation=validation))
            files.append(dest / "calibration.json")
            result["test"] = predict(held)
            result["test_metrics"] = metrics.measure(family, held, result["test"], cutoff)
    result["seconds"] = round(monotonic()-started, 3)
    finish(folder, dest, params, result, files)
    return result


def summary(family, reports, films):
    rows = []
    for seed in sorted({r["seed"] for r in reports}):
        pair = {}
        for arm in ARMS:
            trials = [r for r in reports if r["seed"] == seed and r["arm"] == arm]
            pair[arm] = metrics.summarize(family, trials, films)
        rows.append(dict(seed=seed, **pair))
    return rows


def text_report(family, rows):
    unit = "病灶" if family == "yolo" else "影像"
    lines = [f"# {family.upper()} 分组五折对照", "",
             f"命中与漏检按{unit}计。阴性误报只统计 16 张历史阴性片。每个种子单列，不能累加为更多样本。",
             "", "|种子|方案|范围|门槛|命中|误报|漏检|阴性片误报|小病灶命中|重复框|",
             "|---:|---|---|---|---:|---:|---:|---:|---:|---:|"]
    for row in rows:
        for arm in ARMS:
            for scope, policies in row[arm].items():
                for policy, m in policies.items():
                    n = f"{m['false_films']}/{m['negatives']}" if m["negatives"] else "—"
                    small = f"{m['small_tp']}/{m['small_targets']}" if m.get("small_targets") else "—"
                    lines.append(f"|{row['seed']}|{arm}|{scope}|{policy}|{m['tp']}|{m['fp']}|{m['fn']}|{n}|{small}|{m.get('duplicate_fp','—')}|")
    return "\n".join(lines) + "\n"


def run(films, root, stage, family, batch):
    import torch
    config = settings(family, batch, check_cuda(family))
    home = root / family
    features = dino.features(films) if family == "dino" else None
    if stage == "smoke":
        trial(home / stage, config, films, features, "expanded", 0, 42, stage)
        return
    seeds = SEEDS if family == "yolo" else (42,)
    reports = []
    for seed in seeds:
        for fold in range(5):
            for arm in ARMS:
                folder = home / "cv" / f"s{seed}-f{fold}-{arm}"
                if stage == "refit" and not (folder / "complete.json").is_file():
                    raise ValueError(f"Run cv for {family} before refit. Missing {folder}")
                reports.append(trial(folder, config, films, features, arm, fold, seed, "cv"))
                gc.collect()
                torch.cuda.empty_cache()
    rows = summary(family, reports, films)
    save(home / "summary.json", dict(config=config, paired=rows))
    (home / "summary.md").write_text(text_report(family, rows), encoding="utf-8")
    print("Paired report:", home / "summary.md", flush=True)
    if stage == "refit":
        # Never choose a winner by looking at the held-out seed scores.
        cutoff = .2 if family == "yolo" else statistics.median(r["cutoff"] for r in reports if r["arm"] == "expanded")
        if not 0 < cutoff < 1:
            raise ValueError("No usable validation cutoff for the candidate")
        candidate = trial(home / stage, config, films, features, "expanded", None, 42, stage, cutoff)
        print("Unpublished candidate:", home / stage / candidate["onnx"], candidate["sha256"])
