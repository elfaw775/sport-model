"""Local unit checks. No downloads or radiographs needed."""
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from . import preview as p


def box(x, score=.8):
    return dict(x1=x, y1=2., x2=x+12., y2=14., score=score)


class TestPreview(unittest.TestCase):
    def setUp(self):
        self.panel = p.index()["panels"][0]

    def test_hash_pins_all_heads(self):
        from safetensors import safe_open
        expected = p.make_head().state_dict()
        checked = 0
        for panel in p.index()["panels"]:
            for spec in panel["members"]:
                name = f"panel{panel['panel']}-s{spec['seed']}.safetensors"
                path = p.verify(p.HERE/"heads"/name, spec["head_sha256"])
                with safe_open(str(path), framework="pt", device="cpu") as stream:
                    self.assertIsNone(stream.metadata())
                    self.assertEqual(set(stream.keys()), set(expected))
                    for key, ref in expected.items():
                        self.assertEqual(ref.shape, stream.get_tensor(key).shape)
                checked += 1
        self.assertEqual(checked, 15)

    def test_three_different_members_required(self):
        self.assertEqual(p.supplements([], [[box(1),box(1)], [box(1)], []], self.panel), [])
        self.assertEqual(len(p.supplements([], [[box(1)], [box(1)], [box(1)]], self.panel)), 1)
        with self.assertRaises(ValueError):
            p.supplements([], [[box(1)], [box(1)]], self.panel)

    def test_original_vote_cutoffs(self):
        parts = [[box(1)], [box(1)], [box(1,.199)]]
        self.assertEqual(p.supplements([], parts, self.panel), [])
        parts[-1] = [box(1,.20)]
        self.assertEqual(len(p.supplements([], parts, self.panel)), 1)

    def test_priority_and_disjoint_supplements(self):
        original = [box(0)]
        members = [[box(0),box(40)] for _ in range(3)]
        extra = p.supplements(original, members, self.panel)
        self.assertEqual(original, [box(0)])
        self.assertEqual(len(extra), 1)
        self.assertAlmostEqual(extra[0]["x1"], 40.)

    def test_no_fallback_for_bad_or_missing_archive(self):
        with TemporaryDirectory() as temp:
            root = Path(temp)
            entry = self.panel["members"][0]
            with self.assertRaises(ValueError):
                p.local_detector(root, 0, entry)
            path = root / "s42-f0-expanded/run-bogus/fit/weights/last.pt"
            path.parent.mkdir(parents=True)
            path.write_bytes(b"not a model")
            with self.assertRaises(ValueError):
                p.local_detector(root, 0, entry)

    def test_empty_v2_keeps_independent_proposals(self):
        self.assertEqual(p.repair(None, None, [], .7), [])
        self.assertEqual(p.supplements([], [[],[],[]], self.panel), [])

    def test_geometry_and_score_are_separate(self):
        ref = box(4,.236)
        new = p.rebox(ref, [0.,0.,8.,8.])
        self.assertEqual(new["score"], ref["score"])
        self.assertEqual(p.xy(ref), [4,2.,16.,14.])
        self.assertEqual(p.xy(new), [0.,0.,8.,8.])


if __name__ == "__main__":
    unittest.main()
