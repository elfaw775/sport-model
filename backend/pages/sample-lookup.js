import {analyzeImages} from "./analysis.js";
import {getCatalog, sha256} from "./detectors.js";

async function readSamples(spec) {
  const {screening_sha256, screening} = await getCatalog();
  // Keep the build's version query on the optional V3 file. No image identifier,
  // name or digest ever becomes part of this request.
  const url = new URL("./sample-results-v2.json", import.meta.url);
  if (spec.key === "v3") url.pathname = url.pathname.replace(/v2\.json$/, "v3.json");
  const response = await fetch(url, {signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error("HTTP " + response.status);
  const bytes = await response.arrayBuffer();
  if (await sha256(bytes) !== spec.sample_sha256) throw new Error("样片结果文件校验失败");
  const data = JSON.parse(new TextDecoder().decode(bytes));
  if (data.version !== 1 || data.slot_id !== spec.slot_id || data.key !== spec.key ||
      data.model !== spec.model_id || data.sha256 !== spec.sha256 || data.threshold !== spec.threshold ||
      !screening_sha256 || screening?.sha256 !== screening_sha256 || data.screening_sha256 !== screening_sha256 ||
      !data.images || typeof data.images !== "object" || Array.isArray(data.images)) {
    throw new Error("样片结果与本次模型配置不符");
  }
  return data;
}

// A miss is an ordinary uploaded film. A broken or stale table is a separate
// error: do not implicitly start a large model download on a failed lookup.
export async function analyzeSamples(record, spec) {
  if (!["v2","v3"].includes(spec.key)) return null;
  try {
    if (!spec.sample_sha256 || !spec.sample_sizes?.length) throw new Error("样片结果清单缺失");
    if (record.images.some(image => !spec.sample_sizes.includes(image.blob.size))) return null;
    const data = await readSamples(spec);
    const hashes = [];
    for (const image of record.images) {
      const digest = await sha256(await image.blob.arrayBuffer());
      if (!Object.hasOwn(data.images, digest)) return null;
      const row = data.images[digest];
      if (row.width !== image.width || row.height !== image.height) throw new Error("样片尺寸不一致");
      hashes.push(digest);
    }
    // Reuse the live path's per-image checks and atomic batch commit. Only this
    // trusted path may stamp the result as precomputed, never the page worker.
    const batch = await analyzeImages(record, spec, (_blob, _key, {index}) => {
      const {screening, detections} = data.images[hashes[index - 1]];
      return {model:data.model, sha256:data.sha256, threshold:data.threshold, screening, detections};
    });
    for (const [i,item] of batch.results.entries()) {
      item.analysis.source = "sample-precomputed";
      item.analysis.image_sha256 = hashes[i];
    }
    return batch;
  } catch (cause) {
    throw Object.assign(new Error("样片结果读取或校验失败。请重试，或选择本机实测。", {cause}), {status:503});
  }
}
