"""Unpack and verify the 2026-12-12 datasets without starting a training run."""
import argparse
import csv
import hashlib
import tempfile
from collections import Counter
from pathlib import Path
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
DEFAULT = HERE.parents[1] / "work" / "datasets" / "20261212"
SHA256 = {
    "sporthorse_v3": "76046bdfcdbcb8420c21cd5a836a1fc34d976f8a20bd7d1035405c188d3e882b",
    "carpus_v1": "d78580e7c96325e81043b69423d272ecd29f305edf025e937d818a49c1fe6c68",
}
# Per split: images, negative images, boxes.
EXPECTED = {
    "sporthorse_v3": {"train": (128, 11, 133), "val": (13, 3, 12), "test": (12, 2, 12)},
    "carpus_v1": {"train": (68, 63, 5)},
}
REVIEW = {"sporthorse_v3": {"uncertain": 3}, "carpus_v1": {"other": 1}}


def check(ok, detail):
    if not ok:
        raise ValueError(str(detail))


def manifest(path):
    with path.open(encoding="utf-8", newline="") as source:
        return list(csv.DictReader(source, delimiter="\t"))


def prepare_confirmed_carpus(root):
    """Apply the team's decision only to the audited 63 images in this pinned export."""
    sources = manifest(root / "source_manifest.tsv")
    splits = manifest(root / "split_manifest.tsv")
    check(Counter(r["status"] for r in sources) ==
          {"unlabeled": 63, "new_bone_formation": 5, "other": 1}, "Unexpected carpus source")
    index = {r["sha256"]: r for r in manifest(HERE / "index_20261212.tsv")
             if r["dataset"] == "carpus_v1"}
    check(len(index) == 69, "Unexpected carpus index")
    for row in sources:
        item = index.pop(row["sha256"])
        check(row["task"] == item["task"] == "2815800" and
              row["coco_image_id"] == item["coco_image_id"], row["file"])
        if row["status"] == "unlabeled":
            path = root / row["file"]
            check(path.parent == root / "review/unlabeled" and
                  item["finding"] == "无病变" and item["coco_lesion_boxes"] == "0", path)
            target = root / "images/train" / path.name
            check(not target.exists(), target)
            path.rename(target)
            (root / "labels/train" / (target.stem + ".txt")).touch(exist_ok=False)
            row.update(file=target.relative_to(root).as_posix(), status="confirmed_negative")
            splits.append(dict(image=target.stem, category="neg", split="train", class0_boxes=0,
                               class1_boxes=0, reason="project_confirmed_20261212"))
        check(row["file"] == item["image"] and row["status"] == item["status"], item["image"])
    (root / "review/unlabeled").rmdir()
    for filename, rows in [("source_manifest.tsv", sources), ("split_manifest.tsv", splits)]:
        with (root / filename).open("w", encoding="utf-8", newline="") as out:
            writer = csv.DictWriter(out, fieldnames=rows[0].keys(), delimiter="\t", lineterminator="\n")
            writer.writeheader()
            writer.writerows(rows)


def verify(root, hashes, name):
    rows = manifest(root / "split_manifest.tsv")
    splits = {(r["split"], r["image"]): r for r in rows}
    check(len(rows) == len(splits), "Duplicate split record")
    counts = {key: [0, 0, 0] for key in EXPECTED[name]}
    review = Counter()
    for r in manifest(root / "source_manifest.tsv"):
        folder, group, filename = r["file"].split("/")
        image = root / r["file"]
        digest = hashlib.sha256(image.read_bytes()).hexdigest()
        check(digest == r["sha256"] and digest not in hashes, image)
        hashes.add(digest)
        if folder == "review":
            check(group == r["status"], image)
            review[group] += 1
            continue
        check(folder == "images" and group in counts, image)
        if r["status"] in {"reviewed_fracture", "new_bone_formation"}:
            check(group == "train", image)
        row = splits.pop((group, Path(filename).stem))
        label = root / "labels" / group / (image.stem + ".txt")
        lines = label.read_text(encoding="utf-8").splitlines()
        check(len(lines) == int(row["class0_boxes"]) and int(row["class1_boxes"]) == 0, label)
        check((not lines) == (row["category"] == "neg") == (r["status"] in {"v2_negative", "confirmed_negative"}), label)
        for line in lines:
            category, *box = line.split()
            x, y, w, h = map(float, box)
            check(category == "0" and 0 < w <= 1 and 0 < h <= 1
                  and w/2 - 1e-6 <= x <= 1 - w/2 + 1e-6
                  and h/2 - 1e-6 <= y <= 1 - h/2 + 1e-6, label)
        counts[group][0] += 1
        counts[group][1] += int(not lines)
        counts[group][2] += len(lines)
    check(not splits and review == REVIEW[name], (name, review, len(splits)))
    check({s: tuple(v) for s, v in counts.items()} == EXPECTED[name], counts)


def prepare(name, output, hashes):
    archive = HERE / (name + ".zip")
    check(hashlib.sha256(archive.read_bytes()).hexdigest() == SHA256[name],
          f"Archive hash mismatch: {archive}")
    # Keep earlier train-only extracts intact and separate from the corrected dataset.
    target = output / ("carpus_v1_confirmed" if name == "carpus_v1" else name)
    with ZipFile(archive) as z, tempfile.TemporaryDirectory(dir=output) as tmp:
        existing = target.exists()
        check(not target.is_symlink(), target)
        carpus = name == "carpus_v1"
        if not existing or carpus:
            z.extractall(tmp)  # Only the pinned, verified archive above.
        reference = Path(tmp) / name
        if carpus:
            prepare_confirmed_carpus(reference)
        root = target if existing else reference
        expected = ({p.relative_to(reference) for p in reference.rglob("*") if p.is_file()}
                    if carpus else {Path(n).relative_to(name) for n in z.namelist()})
        found = set()
        for path in root.rglob("*"):
            check(not path.is_symlink(), path)
            if path.is_file() and path.name != ".DS_Store" and path.suffix != ".cache":
                found.add(path.relative_to(root))
        check(found == expected, f"Unexpected or missing files in {root}. Use a clean --out directory.")
        if existing:
            for rel in expected:
                original = (reference / rel).read_bytes() if carpus else z.read((Path(name) / rel).as_posix())
                check((root / rel).read_bytes() == original,
                      f"Changed file: {root / rel}. Use a clean --out directory.")
        verify(root, hashes, name)
        if not existing:
            root.rename(target)
    print(f"OK {target / 'data.yaml'}  (images, negatives, boxes) {EXPECTED[name]}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=DEFAULT)
    parser.add_argument("--dataset", choices=["all", *SHA256], default="all")
    args = parser.parse_args()
    out = args.out.resolve()
    out.mkdir(parents=True, exist_ok=True)
    hashes = set()
    for name in SHA256 if args.dataset == "all" else [args.dataset]:
        prepare(name, out, hashes)
    if args.dataset != "sporthorse_v3":
        print("carpus_v1_confirmed has 5 positives and 63 confirmed negatives. No independent validation or test split yet.")


if __name__ == "__main__":
    main()
