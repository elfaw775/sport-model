"""Measure FastAPI's CPU inference path, without HTTP, database, downloads or sample replay.

Run in a separate process with backend dependencies installed, e.g.
    python scripts/benchmark_inference.py --threads 2 4 --rounds 5
Each run recreates verified sessions (OS disk caching may remain). A "batch"
is one multi-image study processed serially. The nearest-rank P95 is the
sample maximum below 20 repeats. Use more rounds to estimate tail latency.
"""
import argparse
from collections import defaultdict
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import platform
from statistics import median
import sys
from time import perf_counter_ns
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from backend import analysis, detector, onnx_models, screening
from backend.demo_library import demo_library

# The first sample is the 23-LF frontal film. Include smaller and larger
# frontal, lateral and composite views. Original bytes remain in memory.
SAMPLES = ("XR-027.jpg", "XR-014.jpg", "XR-018.jpg", "XR-037.jpg", "XR-079.jpg", "XR-083.jpg")


def stats(times):
    ordered = sorted(times)
    return dict(n=len(times), median_ms=round(median(ordered), 3),
                p95_ms=round(ordered[math.ceil(.95 * len(times)) - 1], 3))


def clear_sessions():
    screening._model.cache_clear()
    onnx_models._load.cache_clear()


def benchmark(key, threads, rounds, originals):
    try:
        return measure(key, threads, rounds, originals)
    finally:
        # Do not leave experimental thread counts in either session cache.
        clear_sessions()


def measure(key, threads, rounds, originals):
    spec = detector.DETECTORS[key]
    case = dict(slot_id=spec["slot_id"], has_image=True, status="uploaded")
    weights = detector.WEIGHTS.with_name(spec["filename"])
    ort = onnx_models.ort
    construct = ort.InferenceSession
    cold, warm = defaultdict(list), defaultdict(list)

    def session(*args, **kwargs):
        if threads:
            kwargs["sess_options"].intra_op_num_threads = threads
        return construct(*args, **kwargs)

    def timer(series, name, func):
        def call(*args, **kwargs):
            start = perf_counter_ns()
            result = func(*args, **kwargs)
            series[name].append((perf_counter_ns() - start) / 1e6)
            return result
        return call

    def run(films):
        return analysis.analyze_images(case, enumerate(films), key, enabled=(key,))

    with patch.object(ort, "InferenceSession", session):
        for _ in range(rounds):
            clear_sessions()
            timer(cold, "load_screening", screening._model)()
            timer(cold, "load_detector", detector.verified_session)(weights, spec["sha256"])
            timer(cold, "first_film_after_load", run)(originals[:1])
            cold["load_and_first_film"].append(sum(cold[k][-1] for k in
                ("load_screening", "load_detector", "first_film_after_load")))

    dino = screening._model()[0]
    yolo = detector.verified_session(weights, spec["sha256"])
    for _ in range(rounds):
        timer(warm, "single_23", run)(originals[:1])
    # Instrument actual ONNX sessions and preprocessing functions, without
    # altering the inference path, model inputs or outputs.
    with (patch.object(screening, "_prepare", timer(warm, "prepare_screening", screening._prepare)),
          patch.object(detector, "_prepare", timer(warm, "prepare_detector", detector._prepare)),
          patch.object(dino, "run", timer(warm, "run_screening", dino.run)),
          patch.object(yolo, "run", timer(warm, "run_detector", yolo.run)),
          patch.object(analysis, "infer", timer(warm, "per_film", analysis.infer))):
        for _ in range(rounds):
            results = timer(warm, "study", run)(originals)
    predictions = [json.loads(value) for value in results.values()]
    for row in predictions:
        row.pop("analyzed_at")
    return dict(key=key, providers=dino.get_providers(), intra_op_threads=dino.get_session_options().intra_op_num_threads,
                weight_bytes={path.name:path.stat().st_size for path in (screening.WEIGHTS, weights)},
                cold={name:stats(times) for name, times in cold.items()},
                warm={name:stats(times) for name, times in warm.items()},
                warm_films_per_second=round(len(originals) * rounds * 1000 / sum(warm["study"]), 2),
                detections=[len(row["detections"]) for row in predictions],
                output_sha256=sha256(json.dumps(predictions, sort_keys=True).encode()).hexdigest())


def positive(text):
    value = int(text)
    if value <= 0:
        raise argparse.ArgumentTypeError("expected a positive integer")
    return value


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--threads", nargs="+", type=positive, help="ORT intra-op counts (default: backend setting)")
    parser.add_argument("--rounds", type=positive, default=5, help="repeats per phase and configuration")
    parser.add_argument("--detector", choices=("v2", "v3"), default="v2")
    args = parser.parse_args()
    _, paths = demo_library(ROOT / "training/data/sporthorse_v2")
    originals = [paths[name].read_bytes() for name in SAMPLES]
    print(json.dumps(dict(host=platform.system(), arch=platform.machine(), logical_cpus=os.cpu_count(),
                          ort=onnx_models.ort.__version__, inputs_bytes=dict(zip(SAMPLES, map(len, originals))),
                          runs=[benchmark(args.detector, t, args.rounds, originals) for t in args.threads or [None]]),
                     indent=2))


if __name__ == "__main__":
    main()
