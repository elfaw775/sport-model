"""Synthetic ranking checks. No downloads, archive access or inference needed."""
import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import numpy as np

from training.scripts import evaluate_carpus_probe as probe


class CarpusProbeTest(unittest.TestCase):
    def setUp(self):
        self.names = np.array([f"{i}-LF-DP.jpg" for i in range(15)])
        self.names[-1] = "9-RH-LM.jpg"
        self.y = np.array([1] * 5 + [0] * 10)
        self.x = self.y[:, None].astype(float)

    def test_seed_42_preserves_previous_assignments(self):
        self.assertEqual(probe.stratified_folds(self.y, 42).tolist(),
                         [2, 4, 0, 3, 1, 2, 3, 0, 4, 1, 0, 1, 3, 4, 2])

    def test_pair_held_out_of_fit(self):
        # With either positive held out, the other positive points in the
        # wrong direction. Fitting once on all four would score 0.5.
        names = ["1-LF-ML", "2-RF-DP", "3-RF-LM", "4-LF-DLPMO"]
        result = probe.leave_pair_out(names, np.array([1, 1, 0, 0]), np.array([[10], [1], [3], [2]]))
        self.assertEqual(result["all"], {"pairs": 4, "wins": 0, "ties": 0, "auc": 0.})
        self.assertEqual(result["same_view"]["pairs"], 1)  # LM and ML

    def test_ties_and_empty_view_match(self):
        names = ["1-LF-DP", "2-RF-DP", "3-RF-LM", "4-LF-DLPMO"]
        result = probe.leave_pair_out(names, np.array([1, 1, 0, 0]), np.zeros((4, 2)))
        self.assertEqual(result["all"], {"pairs": 4, "wins": 0, "ties": 4, "auc": .5})
        self.assertIsNone(result["same_view"]["auc"])

    def test_same_splits_for_features_and_view_control(self):
        keep = np.char.find(self.names, "-RH-") < 0
        result = probe.stability(self.names, self.y, self.x, keep, repeats=7)
        runs = result["repeated_five_fold"]
        self.assertEqual(runs["macro_auc"]["mean"], 1.)
        self.assertEqual(runs["view_only_macro_auc"]["mean"], .5)
        self.assertEqual(runs["wins_over_view_only"], 7)
        self.assertEqual(result["leave_pair_out"]["same_view"]["pairs"], 5 * 9)

    def test_stability_mode_keeps_default_files_intact(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(probe, "OUT", Path(tmp)), \
                patch.object(probe, "dataset", return_value=(self.names, self.y, self.x)), \
                contextlib.redirect_stdout(io.StringIO()):
            probe.main([])
            baseline = {p.name: p.read_bytes() for p in Path(tmp).iterdir()}
            self.assertEqual(set(baseline), {"summary.json", "all.csv", "without_RH.csv"})
            probe.main(["--stability"])
            for name, payload in baseline.items():
                self.assertEqual((Path(tmp) / name).read_bytes(), payload)
            result = json.loads((Path(tmp) / "stability.json").read_text())
            self.assertEqual(result["all"]["repeated_five_fold"]["runs"], 500)
            self.assertEqual(result["all"]["negative"], 10)
            self.assertEqual(result["without_RH"]["negative"], 9)
