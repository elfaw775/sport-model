"""Boundary checks for the offline probe. Run python -m unittest scripts.tests.test_probe_localization."""
import unittest
from unittest.mock import Mock

import numpy as np
from PIL import Image

from scripts import probe_localization as probe


class LocalizationProbeTests(unittest.TestCase):
    def test_oracle_reassigns_a_shared_proposal_at_exact_half_iou(self):
        targets = [(0, 0, 10, 10), (10, 0, 20, 10)]
        # One wide box covers both, but can only be assigned once. A second
        # proposal for the left target forces the first match to move right.
        pool = np.array([(0, 0, 20, 10), (0, 0, 10, 10)], dtype=float)
        self.assertEqual(probe.candidate_coverage(pool[:1], targets), (1, [True, True]))
        self.assertEqual(probe.candidate_coverage(pool, targets), (2, [True, True]))
        self.assertEqual(probe.candidate_coverage(pool[:0], targets), (0, [False, False]))
        self.assertEqual(probe.candidate_coverage(pool, []), (0, []))

    def test_merge_retains_strongest_duplicate_and_distinct_region(self):
        high = dict(x1=0, y1=0, x2=12, y2=10, score=.8)
        low = dict(high, score=.2)
        other = dict(high, x1=30, x2=42, score=.5)
        self.assertEqual(probe.merge([low, other, high]), [high, other])
        self.assertEqual(probe.merge([]), [])
        labels = {"a": [(0, 0, 12, 10)]}
        before = probe.localization({"a": [low, high]}, labels, .2)
        after = probe.localization({"a": probe.merge([low, high])}, labels, .2)
        self.assertEqual((before["tp"], before["fp"]), (1, 1))
        self.assertEqual((after["tp"], after["fp"]), (1, 0))

    def test_validation_budget_includes_negatives_and_breaks_ties(self):
        curves = {
            .05: dict(tp=4, fp=3, false_boxes_per_film=.75),
            .10: dict(tp=3, fp=2, false_boxes_per_film=.5),
            .15: dict(tp=3, fp=1, false_boxes_per_film=.25),
            .20: dict(tp=3, fp=1, false_boxes_per_film=.25),
        }
        self.assertEqual(probe.select(curves), .15)
        self.assertEqual(probe.select({k: curves[k] for k in (.05, .10)}), .10)
        box = dict(x1=0, y1=0, x2=12, y2=10, score=.9)
        labels = {"positive": [(0, 0, 12, 10)], "negative": []}
        pred = {k: [box] for k in labels}
        self.assertEqual(probe.localization(pred, labels, .20)["false_boxes_per_film"], .5)

    def test_real_film_tile_offsets_and_letterbox_clipping(self):
        file = probe.ROOT / "training/data/sporthorse_v2/images/test/16-侧位.jpg"
        with Image.open(file) as image:
            tile = probe.windows(*image.size)[-1]
            self.assertEqual(tile, (82, 168, 220, 449))
            # The 138 x 281 crop scales to 314 x 640, with left padding 163.
            # Feed one interior box and one low-scoring box extending past
            # the crop boundary. The latter must appear only in the oracle.
            raw = np.zeros((1, 5, 8400), dtype=np.float32)
            raw[0, :, 0] = (320, 320, 157, 320, .8)
            raw[0, :, 1] = (320, 320, 640, 640, .001)
            session = Mock()
            session.get_inputs.return_value = [Mock()]
            session.run.return_value = [raw]
            boxes, pool = probe.proposals(image, session, tile)
        self.assertEqual(len(boxes), 1)
        expected = (116.5, 238.25, 185.5, 378.75)
        np.testing.assert_allclose([boxes[0][f] for f in probe.FIELDS], expected)
        np.testing.assert_allclose(pool[0], expected)
        np.testing.assert_allclose(pool[1], tile)


if __name__ == "__main__":
    unittest.main()
