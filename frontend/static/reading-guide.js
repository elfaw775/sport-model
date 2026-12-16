function interpretation(screening, count, film) {
  const onFilm = film === "主图" ? "主图上" : film + " 上";
  const locations = count ? `定位到 ${count} 处候选区域` : "未定位到候选区域";
  if (!screening) {
    return {
      title: `历史记录：${locations}`,
      next: count ? `本次仅保存了定位结果。请核对${onFilm}的 AI 候选框，并复核整张片。` : "本次仅保存了定位结果。请查看整张原片。"
    };
  }
  const finding = screening.predicted_positive ? "整片提示可疑" : "整片未触发提示";
  let next;
  if (count) {
    next = screening.predicted_positive
      ? `先核对${onFilm}编号的 AI 候选框，再查看其余区域。`
      : `定位模型单独给出了提示。请逐一核对${onFilm}编号的 AI 候选框，再查看其余区域。`;
  } else {
    next = screening.predicted_positive
      ? `筛查模型提示了整张片，具体位置需要人工查找。请通览${film}，可用矩形或四点四边形标出可疑处。`
      : `请按常规复核整张${film}，并记录人工所见。`;
  }
  return {title: `${finding}，${locations}`, next};
}

function modelSummary(record, escapeHTML, showScreening) {
  if (!record.model) return "";
  const source = record.source === "sample-precomputed" ? "样片预计算结果" :
    record.source === "browser-live" ? "本机实时推理" : "";
  return `<div class="model-version">
    ${source ? "<b>" + source + "</b> · " : ""}<b>定位模型</b> <code>${escapeHTML(record.model)}</code>
    ${Number.isFinite(record.threshold) ? " <span>· 定位阈值 " + record.threshold.toFixed(2) + "</span>" : ""}
    ${showScreening && record.screening ? `<span class="screening-version"><code>${escapeHTML(record.screening.model)}</code> <span>· 筛查阈值 ${Number(record.screening.threshold).toPrecision(5)}</span></span>` : ""}
  </div>`;
}

/** The same stored evidence is shown in the viewer and in the review report. */
export function readingGuide(record, escapeHTML, showNext = true, comparison = "", film = "主图") {
  const boxes = record.detections || [];
  const screening = record.screening;
  const {title, next} = interpretation(screening, boxes.length, film);
  const scores = boxes.map((box, i) => `AI 候选 ${String(i+1).padStart(2,"0")}：${Number(box.score).toFixed(3)}`);
  return `<div class="reading-guide">
    <h3 class="reading-title">${title}</h3>
    ${showNext ? `<p class="reading-next">${record.status === "reviewed" ? (record.empty_review_confirmed ? "报告已签署，复核人已确认本次人工所见与结论留空。" : "报告已签署，请查阅复核人填写的内容。") : escapeHTML(next)}</p>` : ""}
    ${modelSummary(record, escapeHTML, !showNext)}${comparison}
    <details class="model-evidence"><summary>查看模型分数与判断依据</summary>
      <dl>
        <dt>整片筛查</dt><dd>${screening ? `分数 ${Number(screening.score).toPrecision(5)}，提示门槛 ${Number(screening.threshold).toPrecision(5)}。<small>${escapeHTML(screening.model)}</small>` : "本次历史分析未记录整片筛查。"}</dd>
        <dt>图上定位</dt><dd>${Number.isFinite(record.threshold) ? `候选框门槛 ${record.threshold.toFixed(2)}。` : "历史门槛未记录。"}${scores.length ? `<p>${scores.join("、")}</p>` : ""}<small>${record.model ? escapeHTML(record.model) : "本次历史分析未记录模型版本。"}</small></dd>
      </dl>
      <p>达到各自门槛时才显示提示。模型分数用于比较门槛，不能换算成患病概率。</p>
    </details></div>`;
}
