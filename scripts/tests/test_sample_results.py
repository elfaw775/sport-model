"""Check the embedded model catalog and two read-only examples. Use scripts/build-example-reports.py --check for CPU replay."""
from hashlib import sha256
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path
import re
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from PIL import Image, ImageOps

from backend.demo_library import demo_library


ROOT = Path(__file__).resolve().parents[2]
spec = spec_from_file_location("build_pages", ROOT / "scripts/build-pages.py")
pages = module_from_spec(spec)
spec.loader.exec_module(pages)
REPORTS = {"v2": "example-reports.json", "v3": "example-reports-v3.json"}


class SampleResultsTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.output = Path(temp.name)
        (self.output / "static").mkdir()
        (self.output / "ort").mkdir()
        (self.output / "ort/ort-wasm-simd-threaded.wasm").write_bytes(b"wasm")
        for name in REPORTS.values():
            (self.output / "static" / name).write_bytes((ROOT / "frontend/static" / name).read_bytes())

    def package(self, enabled=tuple(REPORTS)):
        # Exercise the actual catalog writer without packaging weights or touching the public build.
        with patch.object(pages, "write_model_chunks", return_value=[]), patch.object(pages, "model_pack", return_value={}):
            pages.package_models(self.output, list(enabled), 4)
        return json.loads((self.output / "models/detectors.json").read_bytes())

    def check_embedded_catalog(self, enabled):
        catalog = self.package(enabled)
        # Verify the final module after versioning rewrites linked asset URLs.
        pages.version_assets(self.output, "test-build")
        data = (self.output / "models/detectors.json").read_bytes()
        module = (self.output / "model-pins.js").read_text(encoding="utf-8")
        pins = re.findall(r"^export const (catalogHash|catalogText)\s*=\s*(.+);$", module, re.MULTILINE)
        self.assertCountEqual([key for key, _ in pins], ["catalogHash", "catalogText"])
        values = {key: json.loads(literal) for key, literal in pins}
        self.assertEqual(values["catalogText"].encode("utf-8"), data)
        self.assertEqual(values["catalogHash"], sha256(data).hexdigest())
        self.assertEqual([d["key"] for d in catalog["detectors"]], enabled)

    def test_embedded_catalog_v2_only(self):
        self.check_embedded_catalog(["v2"])

    def test_embedded_catalog_with_v3(self):
        self.check_embedded_catalog(["v2", "v3"])

    def test_only_two_read_only_examples_are_pinned(self):
        catalog = self.package()
        samples, files = demo_library(ROOT / "training/data/sporthorse_v2")
        self.assertEqual(len(samples), 84)
        self.assertFalse(list(self.output.rglob("sample-results*.json")))
        self.assertEqual([d["key"] for d in catalog["detectors"]], list(REPORTS))
        for detector in catalog["detectors"]:
            self.assertNotIn("sample_sha256", detector)
            self.assertNotIn("sample_sizes", detector)
            payload = (self.output / "static" / REPORTS[detector["key"]]).read_bytes()
            self.assertEqual(detector["report_sha256"], sha256(payload).hexdigest())
            rows = json.loads(payload)
            self.assertEqual([r["id"] for r in rows], ["18", "75"])
            for row in rows:
                source = files[row["public_filename"]]
                self.assertEqual(source.name, row["filename"])
                self.assertTrue(source.name.startswith(row["id"] + "-"))
                self.assertEqual(row["image_sha256"], sha256(source.read_bytes()).hexdigest())
                with Image.open(source) as image:
                    self.assertEqual(ImageOps.exif_transpose(image).size, (row["width"], row["height"]))
                film = row["screening"]
                self.assertTrue(0 <= film["score"] <= 1)
                self.assertIs(film["predicted_positive"], film["score"] >= film["threshold"])
                for box in row["detections"]:
                    self.assertTrue(row["threshold"] <= box["score"] <= 1)
                    self.assertTrue(0 <= box["x1"] < box["x2"] <= row["width"])
                    self.assertTrue(0 <= box["y1"] < box["y2"] <= row["height"])

    def test_extra_example_rejected(self):
        path = self.output / "static" / REPORTS["v2"]
        rows = json.loads(path.read_bytes())
        path.write_text(json.dumps(rows + [dict(rows[0], id="23")]))
        with self.assertRaisesRegex(SystemExit, "Unexpected example report"):
            self.package()

    def test_stale_screening_rejected(self):
        path = self.output / "static" / REPORTS["v3"]
        rows = json.loads(path.read_bytes())
        rows[0]["screening"]["model"] = "old"
        path.write_text(json.dumps(rows))
        with self.assertRaisesRegex(SystemExit, "Unexpected example report"):
            self.package()


if __name__ == "__main__":
    unittest.main()
