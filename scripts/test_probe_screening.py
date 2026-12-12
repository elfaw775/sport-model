"""Unit tests for the offline, frozen whole-film probe."""
import unittest

import numpy as np

from scripts import probe_screening as probe


class ScreeningProbeTests(unittest.TestCase):
    def test_project_and_mirror_mask_in_unpadded_coordinates(self):
        tensor = np.arange(3 * 6 * 6, dtype=np.float32).reshape(1, 3, 6, 6)
        bounds = (1, 0, 4, 6, 8, 12)
        for mirrored, left in ((False, 1), (True, 3)):
            actual = probe.mask(tensor, bounds, [(1, 2, 4, 5)], mirrored)
            expected = tensor.copy()
            region = expected[:, :, 1:3, left:left+2]
            region[:] = region.mean(axis=(2, 3), keepdims=True)
            np.testing.assert_array_equal(actual, expected)
        self.assertEqual(tensor[0, 0, 1, 1], 7)

    def test_shuffle_preserves_padding_and_channel_correspondence(self):
        edge = probe.screening.EDGE
        tensor = np.zeros((1, 3, edge, edge), dtype=np.float32)
        left, right = edge//4, 3*edge//4
        ramp = np.arange(edge*edge//2).reshape(edge, edge//2)
        tensor[0, :, :, left:right] = [ramp, ramp+2, ramp+3]
        results = dict(probe.variants(tensor, 1, 2, []))
        self.assertNotIn("annotation_mask", results)
        for variant in ("blur_sigma_1", "blur_sigma_2", "shuffled_pixels"):
            self.assertFalse(results[variant][:, :, :, :left].any())
            self.assertFalse(results[variant][:, :, :, right:].any())
        changed = results["shuffled_pixels"][0, :, :, left:right]
        self.assertFalse(np.array_equal(changed[0], ramp))
        np.testing.assert_array_equal(np.sort(changed[0], axis=None), ramp.ravel())
        np.testing.assert_array_equal(changed[2], changed[0]+3)

    def test_threshold_is_inclusive_and_switches_are_paired(self):
        scores = {"original": [.2, .1], "changed": [.19, .21]}
        result = probe.summarize(scores, .2)
        self.assertEqual(result["original"]["triggered"], 1)
        self.assertEqual(result["changed"]["switched"], 2)
        for bad in ([], [.1, np.nan], [.1, np.inf]):
            with self.assertRaises(ValueError):
                probe.summarize(dict(scores, changed=bad), .2)


if __name__ == "__main__":
    unittest.main()
