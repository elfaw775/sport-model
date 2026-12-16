import { checkResult, getCatalog, legacySlot } from "./detectors.js";

export const caseSlot = record => record.slot_id === undefined ? legacySlot : record.slot_id;

// Never apply a historical primary result to another film. Reconstruct the
// public view only; do not rewrite old records or fill in today's model hash.
export function analysisFor(record, image) {
  if (image.analysis !== undefined) return image.analysis;
  if (image.id !== "primary" || !(record.model || record.analyzed_at)) return null;
  return {
    slot_id:caseSlot(record), detector:null, sha256:null, model:record.model ?? null,
    threshold:record.threshold ?? null, analyzed_at:record.analyzed_at ?? null,
    screening:record.screening ?? null, detections:record.detections ?? []
  };
}

// Keep only one decoded image in flight. No IndexedDB transaction stays open
// during model execution and no individual result is published before commit.
export async function analyzeImages(record, spec, runInference) {
  const {screening} = await getCatalog();
  const analyzed_at = new Date().toISOString();
  const batch = {slot:spec.slot_id, revision:record.evidence_revision, results:[]};
  for (const [index,image] of record.images.entries()) {
    const progress = {caseId:record.id, index:index+1, total:record.images.length};
    try {
      const result = await runInference(image.blob, spec.key, progress);
      checkResult(spec, result, image, screening);
      batch.results.push({id:image.id, analysis:{
        slot_id:spec.slot_id, detector:spec.key, model:result.model, sha256:result.sha256,
        threshold:result.threshold, nms_iou:result.nms_iou, analyzed_at, source:"browser-live",
        screening:result.screening, detections:result.detections
      }});
    } catch (error) {
      const failure = new Error(`第 ${index+1} 张影像分析失败。整组结果未保存。${error.message}`, {cause:error});
      throw Object.assign(failure, {status:503});
    }
  }
  return batch;
}

// Called only inside a read/write transaction, against its freshly read case.
// Originals are immutable and each attachment or evidence edit bumps revision.
export function commitAnalysis(record, {slot, revision, results}) {
  if (record.status !== "uploaded" || caseSlot(record) !== slot || record.evidence_revision !== revision ||
      !results.length || results.length !== record.images.length ||
      results.some((item,i) => item.id !== record.images[i].id)) {
    throw Object.assign(new Error("分析期间病例或影像已变化，请刷新后重新核对。"), {status:409});
  }
  for (const [i,item] of results.entries()) record.images[i].analysis = item.analysis;
  // The v1 top-level fields still describe only the primary image.
  const {screening, detections, model, threshold, analyzed_at} = results[0].analysis;
  Object.assign(record, {slot_id:slot, screening, detections, model, threshold, analyzed_at, status:"analyzed"});
  delete record.pending_detector;
  record.evidence_revision++;
}
