import { readingGuide } from "./reading-guide.js";

// Missing on historical records, explicitly null on reference films.
// Never carry a primary finding over to an attachment.
export function filmAnalysis(record, image) {
  if (image.analysis !== undefined) return image.analysis;
  return image.id === "primary" && (record.model || record.analyzed_at) ? record : null;
}

export const filmName = image => image.id === "primary" ? "主图" : "附图 " + image.id;

export function signalText(result) {
  if (!result) return "未分析 · 仅供对照";
  const signal = !result.screening ? "仅定位" : result.screening.predicted_positive ? "筛查可疑" : "筛查未提示";
  return signal + " · " + (result.detections?.length || 0) + " 框";
}

export const reviewResultLabels = {
  all:"全部", "screen-only":"筛查可疑 · 无定位框", both:"筛查可疑 · 有定位框",
  "boxes-only":"仅定位提示", neither:"两项均未提示", legacy:"旧版无整片结果", reference:"含未分析影像"
};

function resultKey(result) {
  if (!result) return "reference";
  if (!result.screening) return "legacy";
  const hasBoxes = result.detections?.length;
  if (result.screening.predicted_positive) return hasBoxes ? "both" : "screen-only";
  return hasBoxes ? "boxes-only" : "neither";
}

// Match on individual films. Positive screening and a box on different
// films must never be collapsed into a single concordant finding.
export function reviewResultKeys(record) {
  const keys = new Set(record.images.map(image => resultKey(filmAnalysis(record, image))));
  if (keys.size > 1) keys.delete("neither");
  return keys;
}

function needsReview(result) {
  return Boolean(result?.screening?.predicted_positive || result?.detections?.length);
}

function filmGuide(record, image, escape) {
  const result = filmAnalysis(record, image);
  if (!result) return '<p class="reference-film">此片未分析，仅供对照。请人工核对原片。</p>';
  return readingGuide({...result, status:record.status, empty_review_confirmed:record.empty_review_confirmed},
    escape, true, "", filmName(image));
}

export function reportResults(record, escape) {
  return record.images.map(image => `<section class="card model-summary" data-film="${escape(image.id)}">
    <h2>${escape(filmName(image))} · ${escape(image.projection)} · AI 辅助结果</h2>
    ${filmGuide(record, image, escape)}</section>`).join("");
}

export function resultStrip(record, escape) {
  if (record.images.length < 2) return "";
  return `<div id="film-results" role="group" aria-label="逐片结果，选择影像查看">
    ${record.images.map(image => {
      const result = filmAnalysis(record, image);
      return `<button type="button" data-result-image="${escape(image.id)}" aria-pressed="${image.id === "primary"}"
        class="film-result${needsReview(result) ? " flagged" : ""}" title="${escape(image.filename)}">
        <b>${escape(filmName(image))} · <span>${escape(image.projection)}</span></b><small>${signalText(result)}</small></button>`;
    }).join("")}</div>`;
}

// Keep the same buttons and expanded evidence while drawing or editing
// metadata. Switch the guide only when the active film or result changes.
export function bindSummary(host, record, escape) {
  const guide = host.querySelector("#current-result");
  const strip = host.querySelector("#film-results");
  let previous;
  return image => {
    const result = filmAnalysis(record, image);
    if (previous === image) return;
    previous = image;
    host.classList.toggle("has-detections", Boolean(result?.detections?.length));
    host.classList.toggle("no-detections", Boolean(result && !result.detections?.length));
    host.classList.toggle("review-prompt", record.status !== "reviewed" && needsReview(result));
    host.querySelector(".result-meta b").textContent = filmName(image) + " · 阅片提示";
    guide.innerHTML = filmGuide(record, image, escape);
    if (!strip) return;
    for (const button of strip.children) {
      const selected = button.dataset.resultImage === image.id;
      button.setAttribute("aria-pressed", String(selected));
      if (!selected) continue;
      button.querySelector("span").textContent = image.projection;
      const start = button.offsetLeft, end = start + button.offsetWidth;
      if (start < strip.scrollLeft) strip.scrollLeft = start;
      else if (end > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = end - strip.clientWidth;
    }
  };
}
