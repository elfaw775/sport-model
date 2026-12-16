"""Run with python -m unittest scripts.tests.test_evaluate_models after installing backend dependencies."""
import csv
import unittest
from pathlib import Path

from scripts.evaluate_models import ROOT, film_metrics, historical_folds, localization, ranking


class EvaluationTests(unittest.TestCase):
    def test_positives_only_cannot_estimate_false_positive_rate(self):
        result = film_metrics([(1, 1), (1, 0)])
        self.assertEqual(result["sensitivity"], .5)
        for field in ("specificity", "precision", "accuracy", "false_positive_rate", "false_positive_rate_ci95"):
            self.assertIsNone(result[field])

    def test_wrist_majority_baseline_does_not_identify_any_positives(self):
        result = film_metrics([(1, 0)] * 5 + [(0, 0)] * 63)
        self.assertEqual(result["accuracy"], 63 / 68)
        self.assertEqual(result["sensitivity"], 0)
        self.assertEqual(result["balanced_accuracy"], .5)
        self.assertIsNone(result["precision"])

    def test_fold_replay_checks_membership_and_recovers_frozen_results(self):
        with (ROOT / "training/data/index_20261212.tsv").open(encoding="utf-8", newline="") as f:
            old = {Path(r["image"]).stem: (r["split"], int(r["status"] == "v2_positive"))
                   for r in csv.DictReader(f, delimiter="\t") if r["status"] in {"v2_positive", "v2_negative"}}
        scores = historical_folds(old)
        self.assertEqual([scores[m]["fn"] for m in ("original", "retrained", "dino")], [15, 20, 2])
        dino = scores["dino"]
        self.assertEqual(dino["accuracy"], 82/84)
        self.assertEqual(dino["false_positive_rate"], 0)
        self.assertAlmostEqual(dino["false_positive_rate_ci95"][1], .1936, places=4)
        old.popitem()
        with self.assertRaisesRegex(ValueError, "one out-of-fold"):
            historical_folds(old)

    def test_ties_are_order_invariant(self):
        pairs = [(1, .5), (0, .5), (0, .5)]
        self.assertEqual(ranking(pairs), (.5, 1/3))
        self.assertEqual(ranking(pairs), ranking(pairs[::-1]))

    def test_off_target_boxes_do_not_count_as_hits(self):
        hit = dict(score=.2, x1=0, y1=0, x2=10, y2=10)
        missed = dict(hit, x1=20, x2=30)
        targets = {"a": [(0, 0, 10, 10)], "b": [(0, 0, 10, 10)], "c": []}
        boxes = {"a": [hit, hit], "b": [missed], "c": [dict(hit, score=.19)]}
        result = localization(boxes, targets, .2)
        self.assertEqual([result[k] for k in ("tp", "fp", "fn")], [1, 2, 1])
        self.assertEqual(result["positive_films_with_any_box"], 2)
        self.assertEqual(result["positive_films_with_match"], 1)
        self.assertEqual(result["negative_films_with_any_box"], 0)
        self.assertEqual(result["false_boxes_per_film"], 2/3)
        with self.assertRaisesRegex(ValueError, "one prediction"):
            localization({}, targets, .2)


if __name__ == "__main__":
    unittest.main()
