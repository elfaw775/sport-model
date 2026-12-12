// A local, filename-independent suggestion for single-view fetlock radiographs.
// The score is a ridge margin, NOT a probability. Never use this for diagnosis.
import { weights, intercept, margin } from "./projection-weights.js";

const unknown = (reason, score = 0) => ({projection: "未确认", score, reason});
const side = 64;

// Average 4 × 4 regularly spaced samples in each cell, shared with train-projection.mjs.
// Sampling the decoded bitmap directly avoids browser-specific resampling filters.
function toGrid(pixels, width, height) {
  const grid = new Float64Array(side * side);
  let colored = 0;
  for (let y = 0; y < 256; ++y) {
    const row = Math.floor((y + 0.5) * height / 256) * width;
    for (let x = 0; x < 256; ++x) {
      const pos = 4 * (row + Math.floor((x + 0.5) * width / 256));
      const r = pixels[pos], g = pixels[pos + 1], b = pixels[pos + 2];
      if (Math.max(r,g,b) - Math.min(r,g,b) > 24) ++colored;
      grid[(y >> 2) * side + (x >> 2)] += Math.round(0.299*r + 0.587*g + 0.114*b) / 16;
    }
  }
  return colored > 0.08 * 256 * 256 ? null : grid;
}

function gradientFeatures(gray) {
  const features = new Float64Array(640);
  for (let y = 1; y < side - 1; ++y) {
    for (let x = 1; x < side - 1; ++x) {
      const i = side*y + x;
      const dx = gray[i+1] - gray[i-1], dy = gray[i+side] - gray[i-side];
      const norm = Math.hypot(dx, dy);
      const angle = (Math.atan2(dy, dx) * 8 / Math.PI + 8) % 8;
      const bin = Math.floor(angle), fraction = angle - bin;
      for (const cell of [4 * (y >> 4) + (x >> 4), 16 + 8 * (y >> 3) + (x >> 3)]) {
        features[cell * 8 + bin] += norm * (1 - fraction);
        features[cell * 8 + ((bin + 1) % 8)] += norm * fraction;
      }
    }
  }
  const total = features.subarray(0, 128).reduce((sum, v) => sum + v, 0);
  if (!(total > 0)) return null;
  for (let i = 0; i < features.length; ++i) features[i] = Math.sqrt(features[i] / (2 * total));
  return features;
}

export function projectionFeatures(pixels, width, height) {
  if (width < 64 || height < 64 || pixels?.length !== width * height * 4)
    return unknown("图像分辨率不足");
  if (width >= height || width < 0.3 * height)
    return unknown("横幅、拼接或特殊比例，请手选");
  const gray = toGrid(pixels, width, height);
  if (!gray) return unknown("仅支持灰度球节片");
  const mean = gray.reduce((sum, x) => sum + x, 0) / gray.length;
  const variance = gray.reduce((sum, x) => sum + (x - mean) ** 2, 0) / gray.length;
  if (variance < 16 ** 2) return unknown("图像对比度不足");
  const features = gradientFeatures(gray);
  return features ? {features} : unknown("无法识别方向");
}

export function classifyProjection(pixels, width, height) {
  const result = projectionFeatures(pixels, width, height);
  if (!result.features) return result;
  const {features} = result;
  const value = features.reduce((s, v, i) => s + v * weights[i], intercept);
  if (!Number.isFinite(value)) return unknown("无法识别方向");
  const score = Math.abs(value);
  if (score < margin) return unknown("方向不确定，请手选", score);
  return {projection: value > 0 ? "侧位" : "正位", score, reason: "球节影像模型建议"};
}

export async function suggestProjection(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
    const {width, height} = bitmap;
    if (width * height > 16777216) return unknown("大尺寸影像，请手选");
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", {willReadFrequently: true});
    ctx.drawImage(bitmap, 0, 0);
    const {data} = ctx.getImageData(0, 0, width, height);
    return classifyProjection(data, width, height);
  } catch {
    return unknown("暂时无法识别，请手选");
  } finally {
    bitmap?.close();
  }
}
