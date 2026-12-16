"""Paired film and box metrics. Never pool calibration scores across different heads."""
from collections import Counter
from math import isfinite

from training.scripts.compare_detectors import match_boxes

GRID = (.01, .025, .05, .075, .10, .15, .20, .25, .30, .40, .50, .60, .70, .80, .90, .95, .99, 1.001)


def ratio(n, d):
    return n/d if d else None


def tally(family, film, prediction, cutoff):
    positive = bool(film.boxes)
    if family == "yolo":
        for box in prediction:
            if (not all(isfinite(box[k]) for k in ("score","x1","x2","y1","y2"))
                    or not 0 <= box["score"] <= 1 or box["x2"] <= box["x1"] or box["y2"] <= box["y1"]):
                raise ValueError(f"Invalid detection for {film.key}")
        remaining, fp, duplicates = match_boxes(prediction, film.boxes, cutoff)
        small = sum(film.small)
        found = dict(tp=len(film.boxes)-len(remaining), fp=fp, fn=len(remaining), duplicate_fp=duplicates,
                     small_targets=small, small_tp=small-sum(film.small[i] for i in remaining))
        flagged = found["tp"] + found["fp"] > 0
    elif family == "dino":
        if not 0 <= prediction <= 1:
            raise ValueError(f"Invalid screening score for {film.key}")
        flagged = prediction >= cutoff
        found = dict(tp=int(positive and flagged), fp=int(not positive and flagged),
                     fn=int(positive and not flagged))
    else:
        raise ValueError(family)
    return dict(films=1, negatives=int(not positive), false_films=int(not positive and flagged), **found)


def combine(rows):
    total = Counter()
    for row in rows:
        total.update(row)
    tp, fp, fn = (total[k] for k in ("tp","fp","fn"))
    result = dict(total, recall=ratio(tp, tp+fn), precision=ratio(tp, tp+fp),
                  negative_fpr=ratio(total["false_films"], total["negatives"]))
    if "small_targets" in total:
        result.update(small_recall=ratio(total["small_tp"], total["small_targets"]),
                      fp_per_film=ratio(fp, total["films"]))
    return result


def measure(family, films, predictions, cutoff):
    if not films or {f.key for f in films} != predictions.keys() or len(films) != len(predictions):
        raise ValueError("Prediction keys do not exactly match the requested partition")
    return combine(tally(family, f, predictions[f.key], cutoff) for f in films)


def calibrate(family, validation, scores):
    """Validation only. DINO maximizes balanced accuracy, YOLO limits false boxes/film."""
    if family == "dino":
        candidates = sorted(set(scores.values()) | {1.001})

        def rank(t):
            result = measure(family, validation, scores, t)
            neg = result["negatives"]
            pos = result["films"] - neg
            if not min(pos, neg):
                raise ValueError("Calibration needs both classes")
            return (result["tp"] * neg - result["fp"] * pos, result["tp"], t)
        return max(candidates, key=rank)
    feasible = []
    for t in GRID:
        result = measure(family, validation, scores, t)
        if result["fp_per_film"] <= .5:
            feasible.append((result["tp"], -result["fp"], -abs(t-.2), t))
    return max(feasible)[-1]


def summarize(family, reports, films):
    """Accumulate one held-out prediction per film per seed, with paired comparisons."""
    expected = {f.key for f in films}
    by_key = {f.key: f for f in films}
    rows = {}
    for report in reports:
        fold = report["fold"]
        held = {f.key for f in films if f.fold == fold}
        if held != report["test"].keys() or rows.keys() & held:
            raise ValueError("A film is missing, repeated or evaluated on the wrong fold")
        for key, output in report["test"].items():
            cutoffs = {"calibrated":report["cutoff"]}
            if family == "yolo":
                cutoffs["fixed_020"] = .20
            rows[key] = {name:tally(family, by_key[key], output, t) for name,t in cutoffs.items()}
    if rows.keys() != expected:
        raise ValueError("Incomplete out-of-fold predictions")
    cohorts = {"all":films, "historical":[x for x in films if x.source != "new"],
               "additions":[x for x in films if x.source == "new"]}
    return {cohort:{policy:combine(rows[f.key][policy] for f in members)
                    for policy in next(iter(rows.values()))} for cohort,members in cohorts.items()}
