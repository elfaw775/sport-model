import {catalogHash} from "./model-pins.js";

export async function sha256(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2, "0")).join("");
}

let catalog;
async function readCatalog() {
  const response = await fetch(new URL("./models/detectors.json", import.meta.url),
    {cache:"no-store", signal:AbortSignal.timeout(30000)});
  if (!response.ok) throw new Error("定位模型清单暂时不可用，请刷新页面。");
  const bytes = await response.arrayBuffer();
  if (await sha256(bytes) !== catalogHash) throw new Error("定位模型清单校验失败，请刷新页面。");
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function getCatalog() {
  return catalog ??= readCatalog().catch(error => { catalog = undefined; throw error; });
}

// Only records created before slot routing use this fallback.
export const legacySlot = "fetlock-fracture";

export async function getSlots() {
  const data = await getCatalog();
  return data.slots || [{id:legacySlot, site:"球节", lesion:"骨折", detector:data.default, status:"active"}];
}

export async function detectorForSlot(slotId, key) {
  const slot = (await getSlots()).find(item => item.id === slotId);
  if (!slotId || slot?.status !== "active" || !slot.detector) {
    throw new Error("所选部位与病变尚未启用定位模型。");
  }
  // Always check the configured default too: a supplied key cannot bypass
  // a broken or cross-site slot mapping. Never silently fall back on bad input.
  const assigned = await detector(slot.detector);
  const selected = key === undefined ? assigned : await detector(key);
  if (assigned.slot_id !== slotId || selected.slot_id !== slotId || assigned.experimental) {
    throw new Error("检查项目与定位模型不匹配。");
  }
  const {screening} = await getCatalog();
  if (screening && screening.file !== slot.screening) throw new Error("检查项目与筛查模型不匹配。");
  return selected;
}

export async function detector(key) {
  const data = await getCatalog();
  const spec = data.detectors.find(item => item.key === (key === undefined ? data.default : key));
  if (!spec) throw new Error("当前构建未启用所选定位模型。");
  return spec;
}

export function checkResult(spec, result, image, screening) {
  if (result?.model !== spec.model_id || result.threshold !== spec.threshold ||
      result.sha256 !== spec.sha256 || !Array.isArray(result.detections)) {
    throw new Error("实际推理模型与所选版本不一致，请刷新页面。");
  }
  const film = result.screening;
  if (!film?.model || !Number.isFinite(film.score) || film.score < 0 || film.score > 1 ||
      !(film.threshold > 0 && film.threshold < 1) || film.predicted_positive !== (film.score >= film.threshold) ||
      (screening && (film.model !== screening.model_id || film.threshold !== screening.threshold))) {
    throw new Error("整片筛查结果或模型版本无效。");
  }
  for (const {x1, y1, x2, y2, score} of result.detections) {
    if (![x1,y1,x2,y2,score].every(Number.isFinite) || x1 < 0 || y1 < 0 ||
        (image && (x2 > image.width || y2 > image.height)) ||
        x1 >= x2 || y1 >= y2 || score < spec.threshold || score > 1) {
      throw new Error("模型候选区域与当前影像不符。");
    }
  }
}
