import assert from "node:assert/strict";
import test from "node:test";
import { audit, evaluate, validateDecisions } from "../study-audit.mjs";

test("missing negatives and missing predictions have distinct denominators", () => {
  const allMissed = evaluate([{label: 1}], () => 0);
  assert.equal(allMissed.sensitivity.value, 0);
  assert.equal(allMissed.falsePositiveRate, null);
  assert.equal(allMissed.precision, null);
  assert.throws(() => evaluate([{label: 1}], () => undefined), /binary/);
});

test("a one-class group cannot estimate mixed-cohort precision or accuracy", () => {
  for (const label of [0, 1]) {
    const group = evaluate([{label}], () => 1);
    assert.equal(group.precision, null);
    assert.equal(group.accuracy, null);
  }
});

test("screening scores and thresholds must be present, finite and reproduce the decision", () => {
  const row = {image: "film", fold: "1", dino_score: "0.5", dino_threshold: "0.5", dino: "1"};
  validateDecisions([row]);
  for (const field of ["dino_score", "dino_threshold"]) {
    for (const value of [undefined, "", "  ", "NaN", "Infinity", "-Infinity"]) {
      assert.throws(() => validateDecisions([{...row, [field]: value}]), /decision/);
    }
  }
  assert.throws(() => validateDecisions([{...row, dino: "0"}]), /decision/);
  assert.throws(() => validateDecisions([{...row, dino_score: "0.3"}]), /decision/);
  const lower = {...row, image: "next", dino_threshold: "0.4"};
  assert.throws(() => validateDecisions([row, lower]), /thresholds/);
  validateDecisions([row, {...lower, fold: "2"}]);
});

test("archived OOF scores beat the fold-specific height rule on only one extra film", () => {
  const { overall, byView, v3TrainingAdditions, trainingNegativeHeightRange } = audit();
  assert.deepEqual(trainingNegativeHeightRange[5], [743, 768]);
  assert.equal(overall.geometry.accuracy.count, 81);
  assert.equal(overall.dino.accuracy.count, 82);
  assert.equal(overall.dino.sensitivity.count, 66);
  assert.equal(overall.dino.falsePositiveRate.total, 16);
  assert.equal(overall.dino.falsePositiveRate.count, 0);
  assert.ok(Math.abs(overall.dino.falsePositiveRate.wilson95[1] - .19361) < .00001);
  assert.equal(overall.dinoOnlyCorrect, 3);
  assert.equal(overall.geometryOnlyCorrect, 2);
  assert.equal(byView["正位"].dino.fn, 1);
  assert.equal(byView["侧位"].dino.fn, 1);
  assert.equal(byView["正位+侧位"].dino.falsePositiveRate, null);
  assert.equal(byView["正位+斜位"].dino.falsePositiveRate, null);
  assert.deepEqual(v3TrainingAdditions, {count: 69, byFilename: {正位: 51, 侧位: 18}});
});
