"""Fast artifact checks. Run scripts/build_sample_results.py --check for full CPU replay."""
from hashlib import sha256
from io import BytesIO
import json
import unittest

from PIL import Image, ImageOps

from scripts.build_sample_results import OUTPUTS, ROOT, header, matches, public_images
from backend.demo_library import demo_library


class SampleResultsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.reports = {key: json.loads(path.read_bytes()) for key, path in OUTPUTS.items()}

    def test_original_images_and_model_identity(self):
        spec = json.loads((ROOT / "backend/models/dinov2-fetlock-84.json").read_bytes())
        sizes = {}
        for digest, raw in public_images():
            with Image.open(BytesIO(raw)) as image:
                sizes[digest] = ImageOps.exif_transpose(image).size
        self.assertEqual(len(sizes), 84)
        for key, report in self.reports.items():
            self.assertEqual({k: v for k, v in report.items() if k != "images"}, header(key))
            self.assertEqual(report["images"].keys(), sizes.keys())
            self.assertEqual(report["screening_sha256"], spec["sha256"])
            for digest, row in report["images"].items():
                self.assertEqual(set(row), {"width", "height", "screening", "detections"})
                width, height = sizes[digest]
                self.assertEqual((row["width"], row["height"]), (width, height))
                film = row["screening"]
                self.assertEqual(film["model"], spec["model_id"])
                self.assertEqual(film["threshold"], spec["threshold"])
                self.assertTrue(0 <= film["score"] <= 1)
                self.assertIs(film["predicted_positive"], film["score"] >= film["threshold"])
                self.assertEqual(film, self.reports["v2"]["images"][digest]["screening"])
                for box in row["detections"]:
                    self.assertTrue(report["threshold"] <= box["score"] <= 1)
                    self.assertTrue(0 <= box["x1"] < box["x2"] <= width)
                    self.assertTrue(0 <= box["y1"] < box["y2"] <= height)

    def test_original_demo_aliases(self):
        _, files = demo_library(ROOT / "training/data/sporthorse_v2")
        for name, expected in [("23-LF-正位.jpg", {"v2": 0, "v3": 0}), ("16-侧位.jpg", {"v2": 2, "v3": 3})]:
            raw = files[name].read_bytes()
            for key, report in self.reports.items():
                row = report["images"][sha256(raw).hexdigest()]
                self.assertTrue(row["screening"]["predicted_positive"])
                self.assertEqual(len(row["detections"]), expected[key])
                self.assertNotIn(sha256(raw + b"0").hexdigest(), report["images"])

    def test_public_examples_match_both_versions(self):
        for key, report in self.reports.items():
            path = ROOT / "backend/static" / ("example-reports.json" if key == "v2" else "example-reports-v3.json")
            for example in json.loads(path.read_bytes()):
                row = report["images"][example["image_sha256"]]
                self.assertEqual(report["model"], example["model"])
                self.assertEqual(report["threshold"], example["threshold"])
                self.assertTrue(matches(row, {field: example[field] for field in row}))


if __name__ == "__main__":
    unittest.main()
