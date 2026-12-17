"""Optional local reproduction using the original detector archive and audited folds.
The public image entry point never imports this evaluator. Reports aggregate counts only.
"""
import argparse
from collections import Counter
from contextlib import redirect_stdout
import json
from pathlib import Path
import sys
from PIL import Image
from .preview import Preview, xy, iou


def match(boxes, targets):
    # Preserve display priority: V2 in its score order, then the fixed three-vote supplements.
    unmatched = set(range(len(targets)))
    events = []
    for b in boxes:
        values = [iou(xy(b), t) for t in targets]
        best = max(sorted(unmatched), key=values.__getitem__, default=None)
        if best is not None and values[best] >= .50:
            unmatched.remove(best)
            events.append(("hit", best))
        else:
            overlap = max(values, default=0.)
            label = "duplicate" if overlap >= .50 else "near" if overlap >= .10 else "background"
            events.append((label, None))
    return events


def tally(events, film):
    got = {j for label,j in events if label == "hit"}
    return Counter(tp=len(got), fn=len(film.boxes)-len(got), fp=len(events)-len(got),
                   duplicates=sum(label=="duplicate" for label,_ in events),
                   small_tp=sum(film.small[j] for j in got),
                   historical_tp=len(got) if film.source=="old" else 0,
                   negative_alerts=int(not film.boxes and bool(events)))


def analyze(film, result):
    # Select the unseen panel for evaluation only, after the pixel-only entry point has returned.
    panel = result["panels"][film.fold]
    if result["mode"] != "full" or panel["panel"] != film.fold:
        raise ValueError("Expected a complete independent panel run")
    original = result["v2"]
    shifts = panel["corrections"]
    if len(original) != len(shifts) or panel["strict"] != original + panel["supplements"]:
        raise ValueError("Inconsistent call alignment")
    before = match(original, film.boxes)
    strict = match(panel["strict"], film.boxes)
    middle = match([r["moved"] for r in shifts] + panel["supplements"], film.boxes)
    after = match(panel["repaired"], film.boxes)
    original_hits, strict_hits, final_hits = [
        {j for status,j in seq if status=="hit"} for seq in (before,strict,after)]
    counts = Counter(original_near=sum(status=="near" for status,_ in before),
                     gained=len(final_hits-strict_hits), lost=len(strict_hits-final_hits),
                     historical_kept=len(original_hits & final_hits) if film.source=="old" else 0,
                     rescued=0, filtered_near=0)
    kept = iter(after)
    for k, record in enumerate(shifts):
        if not record["retained"]:
            counts["filtered_near"] += int(before[k][0]=="near")
            continue
        current = next(kept)
        counts["rescued"] += int(before[k][0]=="near" and current[0]=="hit"
                                and current==middle[k] and current[1] not in strict_hits)
    stages = dict(v2=before, strict=strict, moved=middle, repaired=after)
    return {name:tally(events,film) for name,events in stages.items()}, counts


def evaluate(engine, films):
    exposed = {f.group for f in films if f.source != "new" and f.path.parent.name != "test"}
    common = [f for f in films if f.group not in exposed]
    profile = (len(common), len({f.group for f in common}), sum(len(f.boxes) for f in common),
               sum(sum(f.small) for f in common), sum(not f.boxes for f in common))
    if profile != (80,77,87,21,2):
        raise ValueError("Cohort differs from the original evaluation")
    summary = {key:Counter() for key in ("v2","strict","moved","repaired")}
    trace = Counter()
    for film in common:
        with Image.open(film.path) as image:
            out = engine.infer(image.convert("RGB"))
        scores, flow = analyze(film, out)
        for name, totals in scores.items():
            summary[name].update(totals)
        trace.update(flow)
    return dict(stages=summary, attribution=trace)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cv-root", type=Path, required=True)
    parser.add_argument("--rad-dir", type=Path, required=True)
    args = parser.parse_args()
    with redirect_stdout(sys.stderr):
        from training.retrain import data
        rows = data.load()
        engine = Preview(args.rad_dir, args.cv_root)
        report = evaluate(engine, rows)
    print(json.dumps(report, allow_nan=False, indent=2))
