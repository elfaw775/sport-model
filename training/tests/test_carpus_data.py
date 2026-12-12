"""Regression checks for the project-confirmed negatives in the December export."""
import tempfile
import unittest
from collections import Counter
from pathlib import Path

from training.data.prepare_20261212 import manifest, prepare


class CarpusDataTest(unittest.TestCase):
    def test_confirmed_labels_are_scoped_to_the_audited_images(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            old = out / "carpus_v1"
            old.mkdir()
            (old / "note").write_text("keep")
            root = out / "carpus_v1_confirmed"
            for _ in range(2):
                prepare("carpus_v1", out, set())
            self.assertEqual((old / "note").read_text(), "keep")
            rows = manifest(root / "source_manifest.tsv")
            self.assertEqual(Counter(r["status"] for r in rows),
                             {"new_bone_formation": 5, "confirmed_negative": 63, "other": 1})
            labels = {p.stem: p.read_text() for p in (root / "labels/train").glob("*.txt")}
            self.assertEqual({s for s, text in labels.items() if text},
                             {"14-LF-LM", "16-RF-DP", "26-LF-DP", "44-LF-DP", "48-LF-DMPLO"})
            self.assertEqual(sum(not text for text in labels.values()), 63)
            self.assertTrue((root / "review/other/17-LF-DP.jpg").is_file())
            self.assertNotIn("17-LF-DP", labels)
            self.assertEqual({p.stem for p in (root / "images/train").glob("*")}, set(labels))
            label = root / "labels/train/1-LF-DP.txt"
            label.write_text("changed")
            with self.assertRaisesRegex(ValueError, "Changed file"):
                prepare("carpus_v1", out, set())
            self.assertEqual(label.read_text(), "changed")
