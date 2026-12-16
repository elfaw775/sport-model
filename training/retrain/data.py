"""Single source of inputs and group assignments for both CUDA experiments."""
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
import re

from PIL import Image

from training.data.prepare_20261212 import DEFAULT, check, manifest, prepare


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
ARCHIVE = "sporthorse_v3"
FOLDS = HERE / "folds.tsv"
SOURCES = {"v2_positive": "old", "v2_negative": "negative", "reviewed_fracture": "new"}
# Conservative same-source groups. The numeric prefixes are proxies, not horse IDs.
MERGE = {48: 32, 148: 29, 2: 1}


@dataclass(frozen=True)
class Film:
    key: str
    path: Path
    label: Path
    source: str
    group: int
    fold: int
    boxes: tuple
    small: tuple


def group_for(name):
    match = re.match(r"^(\d+)-", name)
    check(match, f"Missing source prefix: {name}")
    number = int(match[1])
    return MERGE.get(number, number)


def read_boxes(label, width, height):
    boxes = []
    for line in label.read_text(encoding="utf-8").splitlines():
        _, cx, cy, w, h = map(float, line.split())
        boxes.append(((cx-w/2)*width, (cy-h/2)*height, (cx+w/2)*width, (cy+h/2)*height))
    return tuple(boxes)


def load(folder=DEFAULT):
    folder.mkdir(exist_ok=True, parents=True)
    prepare(ARCHIVE, folder, set())
    root = folder / ARCHIVE
    rows = manifest(FOLDS)
    locked = {row["sha256"]: row for row in rows}
    check(len(locked) == len(rows) == 153, "Incomplete or duplicate fold entries")
    films, assignments = [], {}
    for item in manifest(root / "source_manifest.tsv"):
        if item["status"] == "uncertain":
            continue
        path = root / item["file"]
        source = SOURCES[item["status"]]
        group = group_for(path.name)
        row = locked.pop(item["sha256"])
        fold = int(row["fold"])
        check(row["file"] == item["file"] and int(row["group"]) == group and row["source"] == source, path)
        check(0 <= fold < 5 and assignments.setdefault(group, fold) == fold, f"Leaking group {group}")
        label = root / "labels" / path.parent.name / (path.stem + ".txt")
        with Image.open(path) as img:
            check(img.getexif().get(274, 1) == 1, f"Check orientation before training: {path}")
            check(img.size == (int(item["width"]), int(item["height"])), path)
            boxes = read_boxes(label, *img.size)
            small = tuple(min(x2-x1, y2-y1)*640/max(img.size) < 32 for x1,y1,x2,y2 in boxes)
            img.load()
        films.append(Film(item["sha256"][:16], path, label, source, group, fold, boxes, small))
    check(not locked and len({f.key for f in films}) == 153, "Unexpected film identities")
    check(Counter(f.source for f in films) == {"old": 68, "negative": 16, "new": 69}, "Changed population")
    check(sum(len(f.boxes) for f in films) == 157, "Changed lesion count")
    for fold in range(5):
        counts = Counter(f.source for f in films if f.fold == fold)
        check(counts["negative"] >= 3 and counts["new"] >= 12 and counts["old"] >= 12, counts)
    return sorted(films, key=lambda f: f.key)


def split(films, fold, arm):
    check(arm in ("baseline", "expanded") and fold in range(5), "Unknown arm or fold")
    val_fold = (fold + 1) % 5
    train = [f for f in films if f.fold not in {fold, val_fold} and (arm == "expanded" or f.source != "new")]
    val = [f for f in films if f.fold == val_fold]
    test = [f for f in films if f.fold == fold]
    groups = [{f.group for f in subset} for subset in (train, val, test)]
    check(sum(map(len, groups)) == len(set.union(*groups)), "Groups overlap")
    return train, val, test
