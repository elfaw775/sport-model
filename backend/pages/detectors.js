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

export async function getSlots() {
  const data = await getCatalog();
  return data.slots || [{id:"fetlock-fracture", site:"球节", lesion:"骨折", detector:data.default, status:"active"}];
}

export async function detectorForSlot(slotId) {
  const slot = (await getSlots()).find(item => item.id === slotId);
  if (!slotId || slot?.status !== "active" || !slot.detector) {
    throw new Error("所选部位与病变尚未启用定位模型。");
  }
  return detector(slot.detector);
}

export async function detector(key) {
  const data = await getCatalog();
  const spec = data.detectors.find(item => item.key === (key || data.default));
  if (!spec) throw new Error("当前构建未启用所选定位模型。");
  return spec;
}

export function checkResult(spec, result) {
  if (result?.model !== spec.model_id || result.threshold !== spec.threshold ||
      result.sha256 !== spec.sha256 || !Array.isArray(result.detections)) {
    throw new Error("实际推理模型与所选版本不一致，请刷新页面。");
  }
}
