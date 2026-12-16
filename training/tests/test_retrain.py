"""CPU-only contract tests for the CUDA experiment. No training or network."""
from collections import Counter
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from training.retrain import data, dino, metrics, runner, yolo


class RetrainTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        temp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temp.cleanup)
        cls.films = data.load(Path(temp.name))

    def test_audited_population_and_groups(self):
        self.assertEqual(len(self.films), 153)
        self.assertEqual(sum(len(x.boxes) for x in self.films), 157)
        self.assertEqual(Counter(x.source for x in self.films), {"old": 68, "negative": 16, "new": 69})
        self.assertEqual(len({x.key for x in self.films}), 153)
        groups = {x.path.name: x.group for x in self.films}
        for a, b in [("48-正位.jpg", "32-RF-正位.jpg"), ("148-正位 球节前驱性裂隙骨折.jpg", "29-RF-正位.jpg"),
                     ("1-侧位.png", "2-正位.png"), ("85-RF-侧位.jpg", "85-RF-正位.jpg")]:
            self.assertEqual(groups[a], groups[b])

    def test_identical_held_out_groups_with_no_leakage(self):
        seen = []
        for fold in range(5):
            baseline, val, test = data.split(self.films, fold, "baseline")
            augmented, same_val, same_test = data.split(self.films, fold, "expanded")
            self.assertEqual((val, test), (same_val, same_test))
            self.assertEqual(baseline, [f for f in augmented if f.source != "new"])
            self.assertGreaterEqual(sum(f.source == "negative" for f in test), 3)
            self.assertGreaterEqual(sum(f.source == "new" for f in test), 12)
            groups = [{f.group for f in subset} for subset in (augmented, val, test)]
            self.assertEqual(sum(map(len, groups)), len(set.union(*groups)))
            seen.extend(f.key for f in test)
        self.assertCountEqual(seen, [f.key for f in self.films])

    def test_exactly_one_match_and_no_fake_film_fpr(self):
        one = next(f for f in self.films if f.source == "new" and len(f.boxes) == 1)
        b = dict(zip(("x1","y1","x2","y2"), one.boxes[0]), score=.8)
        result = metrics.measure("yolo", [one], {one.key: [b,b]}, .20)
        self.assertEqual((result["tp"], result["fp"], result["fn"]), (1,1,0))
        self.assertEqual(result["duplicate_fp"], 1)
        self.assertIsNone(result["negative_fpr"])
        with self.assertRaises(ValueError):
            metrics.measure("dino", [one], {}, .2)

    def test_val_calibration_stays_separate(self):
        _, val, test = data.split(self.films, 0, "expanded")
        scores = {x.key: .8 if x.boxes else .1 for x in val}
        t = metrics.calibrate("dino", val, scores)
        self.assertGreater(t, .1)
        self.assertLessEqual(t, .8)
        with self.assertRaises(ValueError):
            metrics.calibrate("dino", val, {**scores, test[0].key: .9})

    def test_only_fit_and_validation_files_are_staged(self):
        tr, val, held = data.split(self.films, 3, "expanded")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            path = yolo.stage(root, tr, val)
            self.assertNotIn("test", json.loads(path.read_bytes()))
            for kind in ("images","labels"):
                files = list((root / kind).glob("*/*"))
                self.assertCountEqual([p.stem for p in files], [f.key for f in tr+val])
                self.assertFalse({p.stem for p in files} & {f.key for f in held})
            self.assertEqual(sum(sum(f.small) for f in self.films if f.source == "new"), 20)

    def test_head_scoring_uses_the_new_parameters(self):
        f, g = self.films[:2]
        vectors = {f.key:np.array([1.,2.]), g.key:np.array([3.,1.])}
        head = dict(mean=np.array([1.,1.]), scale=np.array([2.,1.]), coef=np.array([1.,-1.]),
                    intercept=np.array([0.]))
        scores = dino.predict(head, [f,g], vectors)
        self.assertAlmostEqual(scores[f.key], 1/(1+np.exp(1.)))
        self.assertAlmostEqual(scores[g.key], 1/(1+np.exp(-1.)))

    def test_fixed_and_calibrated_scores_cover_every_film_once(self):
        def outputs(f):
            return [dict(zip(("x1","y1","x2","y2"), b), score=.15) for b in f.boxes]
        reports = [dict(fold=i, test={f.key:outputs(f) for f in self.films if f.fold == i}, cutoff=.1)
                   for i in range(5)]
        summary = metrics.summarize("yolo", reports, self.films)
        self.assertEqual(summary["all"]["calibrated"]["tp"], 157)
        self.assertEqual(summary["all"]["fixed_020"]["fn"], 157)
        self.assertEqual(summary["additions"]["calibrated"]["small_tp"], 20)
        self.assertIsNone(summary["additions"]["calibrated"]["negative_fpr"])
        for bad in (reports[:-1], reports+[reports[0]]):
            with self.assertRaises(ValueError):
                metrics.summarize("yolo", bad, self.films)

    def test_validation_false_box_budget_precedes_recall(self):
        _, val, _ = data.split(self.films, 0, "expanded")
        boxes = {f.key:[dict(x1=0.,x2=1.,y1=0.,y2=1.,score=.3)] for f in val}
        t = metrics.calibrate("yolo", val, boxes)
        self.assertGreater(t, .3)

    def test_only_fully_verified_folds_are_reused(self):
        def fake_fit(films, _, dest):
            self.assertTrue(all(f.fold not in (0,1) for f in films))
            (dest / "head.npz").write_bytes(b"fixture")
            return {}
        seen = []

        def fake_scores(_, films, __):
            seen.append({f.fold for f in films})
            return {f.key: .8 if f.boxes else .1 for f in films}

        with tempfile.TemporaryDirectory() as tmp, patch.object(dino, "fit", side_effect=fake_fit) as fit, \
                patch.object(dino, "predict", side_effect=fake_scores):
            root = Path(tmp)
            params = dict(family="dino")
            args = (root, params, self.films, {}, "expanded", 0, 42, "cv")
            first = runner.trial(*args)
            self.assertEqual(seen, [{1},{0}])
            self.assertEqual(runner.trial(*args), first)
            fit.assert_called_once()
            with self.assertRaises(ValueError):
                runner.trial(root, params, self.films, {}, "baseline", 0, 42, "cv")
            (root / first["checkpoint"]).write_bytes(b"changed")
            with self.assertRaises(ValueError):
                runner.trial(*args)
