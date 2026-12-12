// From repo root after pnpm install, install the two decoder-only dependencies in a temp folder:
//   temp=$(mktemp -d)
//   npm install --prefix "$temp" --ignore-scripts jpeg-js@0.4.4 pngjs@7.0.0
//   NODE_PATH="$temp/node_modules" node --experimental-default-type=module training/scripts/train-projection.mjs --check
// Use --export instead of --check to regenerate the small browser weights file.
// Filename labels are weak supervision only. No feature uses filenames, diagnosis or task IDs.
// This estimates two single views, not anatomy, laterality, or independent obliques.
import {createRequire} from "node:module";
import {createHash} from "node:crypto";
import {readFileSync, writeFileSync} from "node:fs";
import assert from "node:assert/strict";
import {projectionFeatures, classifyProjection} from "../../backend/static/projection.js";

const require = createRequire(import.meta.url);
const {unzipSync} = require("fflate");
const jpeg = require("jpeg-js");
const {PNG} = require("pngjs");
const output = new URL("../../backend/static/projection-weights.js", import.meta.url);
const source = readFileSync(new URL("../data/sporthorse_v3.zip", import.meta.url));
assert.equal(createHash("sha256").update(source).digest("hex"),
  "76046bdfcdbcb8420c21cd5a836a1fc34d976f8a20bd7d1035405c188d3e882b");
const archive = unzipSync(source);
const manifest = new TextDecoder().decode(archive["sporthorse_v3/source_manifest.tsv"]);

function loadRows() {
  const rows = [];
  for (const line of manifest.trim().split(/\r?\n/).slice(1)) {
    const [path, task] = line.split("\t");
    if (!path.startsWith("images/")) continue;
    const [, split, name] = path.split("/");
    const num = parseInt(name, 10);
    const label = name.includes("+") ? 2 : name.includes("正位") ? 0 : name.includes("侧位") ? 1 : -1;
    assert(label !== -1 && Number.isInteger(num));
    const bytes = archive["sporthorse_v3/" + path];
    const image = name.endsWith(".png")
      ? PNG.sync.read(Buffer.from(bytes))
      : jpeg.decode(bytes, {useTArray: true, maxResolutionInMP: 16, maxMemoryUsageInMB: 192});
    const args = [image.data, image.width, image.height];
    const {features} = projectionFeatures(...args);
    rows.push({task, split, name, label, num, valid: !!features, features,
               prediction: classifyProjection(...args).projection});
  }
  return rows;
}

const MARGIN = 0.45;
const RIDGE = 0.05;
const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0);

// Collapse left-right reflections. These symmetric weights let inference use
// the unmirrored feature vector without running a second forward pass.
function symmetric(features) {
  return Array.from(features, (value, i) => {
    const grid = i < 128 ? 4 : 8;
    const row = Math.floor(i / (grid * 8));
    const col = Math.floor(i / 8) % grid;
    const reflected = (row * grid + grid - 1 - col) * 8 + (8 - i % 8) % 8;
    return (value + features[reflected]) / 2;
  });
}

// Solve the small positive definite dual system by Gaussian elimination.
function fit(rows) {
  const X = rows.map(r => [...symmetric(r.features), 1]);
  const y = rows.map(r => 2 * r.label - 1);
  const positives = rows.filter(r => r.label === 1).length;
  const ratio = (rows.length - positives) / positives;
  const weight = y.map(v => v > 0 ? ratio : 1);
  const mean = weight.reduce((a, b) => a + b) / weight.length;
  const A = X.map((a, i) => X.map((b, j) =>
    dot(a, b) + (i === j ? RIDGE * mean / weight[i] : 0)));
  for (let i = 0; i < y.length; ++i) {
    const pivot = A[i][i];
    if (!(pivot > 0)) throw Error("Bad ridge pivot");
    y[i] /= pivot;
    for (let j = i + 1; j < y.length; ++j) A[i][j] /= pivot;
    for (let k = 0; k < y.length; ++k) {
      if (i === k) continue;
      y[k] -= A[k][i] * y[i];
      for (let j = i + 1; j < y.length; ++j) A[k][j] -= A[k][i] * A[i][j];
    }
  }
  const weights = X[0].map((_, j) =>
    +y.reduce((a, b, i) => a + b * X[i][j], 0).toFixed(7));
  const intercept = weights.pop();
  return {intercept, weights};
}

function report(name, model, rows, check = false) {
  let chosen = 0, correct = 0, composite = 0;
  for (const r of rows) {
    const v = r.valid ? model.intercept + dot(r.features, model.weights) : 0;
    const target = Math.abs(v) < MARGIN ? -1 : Number(v > 0);
    if (check) assert.equal(r.prediction, ["正位", "侧位"][target] || "未确认", r.name);
    if (target < 0) continue;
    ++chosen;
    if (target === r.label) ++correct;
    if (r.label === 2) ++composite;
  }
  return {name, total: rows.length, chosen, correct, composite, manual: rows.length - chosen};
}

function train(rows, check) {
  // Healthy images have possible paired views across folds. Exclude them
  // entirely, plus any training image sharing a numeric ID with val/test.
  const excluded = new Set(rows.filter(r => r.split !== "train").map(r => r.num));
  const trainRows = rows.filter(r => r.split === "train" && r.task !== "v2_healthy"
    && !excluded.has(r.num) && r.valid && r.label !== 2);
  const model = fit(trainRows);
  const results = [];
  for (const source of new Set(trainRows.map(r => r.task))) {
    const subset = trainRows.filter(r => r.task === source);
    const others = trainRows.filter(r => r.task !== source);
    results.push(report("Held-out training source " + source, fit(others), subset));
  }
  for (const split of ["val", "test"]) {
    results.push(report(split, model, rows.filter(r => r.split === split), check));
  }
  return {trainCount: trainRows.length, frontal: trainRows.filter(r => !r.label).length, results, model};
}

function serialize(model) {
  return "// Generated by training/scripts/train-projection.mjs from sporthorse_v3.zip.\n"
    + "export const margin = " + MARGIN + ";\n"
    + "export const intercept = " + model.intercept + ";\n"
    + "export const weights = " + JSON.stringify(model.weights) + ";\n";
}

const rows = loadRows();
assert.deepEqual([0, 1, 2].map(k => rows.filter(r => r.label === k).length), [97, 45, 11]);
const check = process.argv.includes("--check");
const {model, trainCount, frontal, results} = train(rows, check);
console.log({trainCount, frontal, lateral: trainCount - frontal, results});
if (check) {
  assert.equal(readFileSync(output, "utf8"), serialize(model));
  assert.equal(trainCount, 91);
  assert.deepEqual(results.map(r => [r.chosen, r.correct, r.composite]),
    [[27,26,0], [29,28,0], [10,10,0], [7,7,0]]);
  assert(rows.filter(r => r.label === 2).every(r => r.prediction === "未确认"));
  assert.equal(classifyProjection(new Uint8Array(64 * 96 * 4), 64, 96).projection, "未确认");
} else if (process.argv.includes("--export")) writeFileSync(output, serialize(model));
