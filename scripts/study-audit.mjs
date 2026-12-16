// Audit already published predictions. Never fit a threshold on the evaluated fold.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { namedProjection } from "../frontend/static/projection-fields.js";

function table(path, sep) {
  const [header, ...lines] = readFileSync(new URL(path, import.meta.url), "utf8")
    .trim().split(/\r?\n/).map(row => row.split(sep));
  return lines.map((row, i) => {
    if (row.length !== header.length || row.some(cell => cell.includes('"'))) {
      throw new Error("Unexpected delimiter or quoting in " + path + " line " + (i + 2));
    }
    return Object.fromEntries(header.map((name, j) => [name, row[j]]));
  });
}

function rate(k, n) {
  if (!n) return null;
  const p = k / n, z = 1.959963984540054, d = n + z*z;
  const mid = k + z*z/2;
  const half = z*Math.sqrt(k*(1-p) + z*z/4);
  return { count: k, total: n, value: p, wilson95: [Math.max(0, (mid-half)/d), Math.min(1, (mid+half)/d)] };
}

export function evaluate(rows, predict) {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (const row of rows) {
    const y = predict(row);
    if (![0, 1].includes(y) || ![0, 1].includes(row.label)) throw Error("Expected binary data");
    if (row.label) { if (y) tp++; else fn++; }
    else { if (y) fp++; else tn++; }
  }
  const mixed = tp + fn > 0 && tn + fp > 0;
  return {
    tp, fp, tn, fn, sensitivity: rate(tp, tp + fn), falsePositiveRate: rate(fp, fp + tn),
    precision: mixed ? rate(tp, tp + fp) : null, accuracy: mixed ? rate(tp + tn, rows.length) : null,
  };
}

// The stored fold decision must be reproducible without re-tuning the cutoff.
export function validateDecisions(scores) {
  const thresholds = new Map();
  for (const r of scores) {
    const score = Number(r.dino_score), threshold = Number(r.dino_threshold);
    if (!r.dino_score?.trim() || !r.dino_threshold?.trim() ||
        !Number.isFinite(score) || !Number.isFinite(threshold) ||
        !/^[01]$/.test(r.dino) || +r.dino !== Number(score >= threshold)) {
      throw Error("Inconsistent screening decision for " + r.image);
    }
    if (thresholds.has(r.fold) && thresholds.get(r.fold) !== threshold) {
      throw Error("Multiple screening thresholds in fold " + r.fold);
    }
    thresholds.set(r.fold, threshold);
  }
}

// Filenames serve as view hints only. Never treat a combined film as single-view.
export function audit() {
  const index = table("../training/data/index_20261212.tsv", "\t");
  const old = index.filter(r => ["v2_positive", "v2_negative"].includes(r.status));
  const byName = new Map(old.map(r => [r.image.split("/").pop().replace(/\.\w+$/, ""), r]));
  const scores = table("../image-study/published/cv84/three-model-oof.csv", ",");
  if (old.length !== 84 || byName.size !== old.length || scores.length !== old.length ||
      new Set(scores.map(r => r.image)).size !== old.length) throw Error("Expected 84 distinct films");
  validateDecisions(scores);
  const rows = scores.map(r => {
    const film = byName.get(r.image);
    if (!film || film.split !== r.historical_split || !/^[01]$/.test(r.label) ||
        !/^[1-5]$/.test(r.fold) || !(+film.height > 0) ||
        (film.status === "v2_positive") !== (r.label === "1")) throw Error("Inconsistent film " + r.image);
    return { label: +r.label, fold: r.fold, dino: +r.dino, height: +film.height, view: namedProjection(film.image) };
  });
  const folds = new Set(rows.map(r => r.fold));
  if (folds.size !== 5) throw Error("Expected five folds");
  const intervals = {};
  for (const fold of folds) {
    const heights = rows.filter(r => r.fold !== fold && !r.label).map(r => r.height);
    if (!heights.length) throw Error("No negatives in the training fold");
    intervals[fold] = [Math.min(...heights), Math.max(...heights)];
  }
  const heightOnly = r => {
    const [low, high] = intervals[r.fold];
    return Number(r.height < low || r.height > high);
  };
  const summarize = group => {
    const dino = evaluate(group, r => r.dino);
    const geometry = evaluate(group, heightOnly);
    return { dino, geometry,
      dinoOnlyCorrect: group.filter(r => r.dino === r.label && heightOnly(r) !== r.label).length,
      geometryOnlyCorrect: group.filter(r => r.dino !== r.label && heightOnly(r) === r.label).length };
  };
  const byView = {};
  for (const view of new Set(rows.map(r => r.view))) {
    byView[view || "unknown"] = summarize(rows.filter(r => r.view === view));
  }
  const added = index.filter(r => r.status === "reviewed_fracture");
  if (!added.length || added.some(r => r.split !== "train")) throw Error("Recheck V3 exposure");
  return {
    scope: "Historical film-level folds, not independent horses. Wilson intervals are descriptive.",
    overall: summarize(rows), byView, trainingNegativeHeightRange: intervals,
    v3TrainingAdditions: { count: added.length, byFilename: Object.fromEntries(
      [...new Set(added.map(r => namedProjection(r.image)))].map(view =>
        [view || "unknown", added.filter(r => namedProjection(r.image) === view).length])) },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(audit(), null, 2));
}
