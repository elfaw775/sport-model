import { filmAnalysis, filmName, signalText } from "./study-results.js";
import {largestQuadrilateral} from "./polygon.js";

const escape = value => String(value ?? "").replace(/[&<>"']/g, char => ({"&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;"}[char]));
const paths = {
  pan:"M8 12V7a1.4 1.4 0 0 1 2.8 0v4-6a1.4 1.4 0 0 1 2.8 0v6-5a1.4 1.4 0 0 1 2.8 0v5-2a1.4 1.4 0 0 1 2.8 0v6c0 4-2.3 6-6.1 6h-1c-2.7 0-4.1-1.8-5.5-3.8l-3.1-4a1.5 1.5 0 0 1 2.2-2z",
  distance:"m3 16 13-13 5 5L8 21zm5-3 2 2m1-5 2 2m1-5 2 2",
  angle:"m18 4-14 15h17M11 19a7 7 0 0 0-2-5",
  rectangle:"M3 5h18v14H3z",
  polygon:"m3 16 5-12 13 3-3 13z",
  "zoom-in":"M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6M7 10h6m-3-3v6",
  "zoom-out":"M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zm-2 5 6 6M7 10h6",
  rotate:"M19.5 10a8 8 0 1 0 .4 4M20 4v6h-6",
  flip:"M12 2v20M9 6 2 18h7zm6 0 7 12h-7z",
  invert:"M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zm-9-9v18m0-18a9 9 0 0 1 0 18",
  reset:"M3 8h6M3 8V2m1 6a8 8 0 1 1-1 8",
  compare:"M3 4h18v16H3zm9 0v16",
  film:"M3 4h18v16H3zm0 4h18m-13-4v4m8-4v4",
  add:"M12 5v14m-7-7h14",
  report:"M6 3h10l3 3v15H6zm9 0v5h4M9 12h7m-7 4h5",
  remove:"M4 6h16M9 6V3h6v3M7 7l1 14h8l1-14m-7 3v7m4-7v7"
};
const icon = name => `<svg class="view-icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
const projections = ["未确认", "正位", "侧位", "斜位", "正位+侧位", "正位+斜位", "背内侧-掌外侧斜位", "背外侧-掌内侧斜位", "其他"];
const qualities = ["未确认", "良好", "一般", "不适合"];
const sequence = index => String(index + 1).padStart(2, "0");
const newView = () => ({zoom:1, rotation:0, flip:false, invert:false, brightness:100, contrast:100, custom:false, x:0, y:0});
const choices = (values, selected) => values.map(value => `<option${value === selected ? " selected" : ""}>${escape(value)}</option>`).join("");
const pointString = points => points.map(p => `${Number(p.x)},${Number(p.y)}`).join(" ");
const annotationTool = tool => tool === "rectangle" || tool === "polygon";
const tools = [["pan","拖动"],["distance","距离"],["angle","角度"],["rectangle","矩形"],["polygon","四点四边形"]];
const shortcuts = {
  ...Object.fromEntries(tools.map(([key], index) => [index + 1, `button[data-tool="${key}"]`])),
  r:"[data-view=rotate]", f:"[data-view=flip]", i:"[data-view=invert]", o:"#viewer-original",
  c:"#viewer-compare", b:"#viewer-boxes", "0":"[data-view=reset]"
};
const presets = {
  "标准": {brightness:100, contrast:100, invert:false},
  "高对比": {brightness:100, contrast:135, invert:false},
  "提亮": {brightness:125, contrast:100, invert:false},
  "反色": {brightness:100, contrast:100, invert:true}
};
const shapeLabel = a => a.kind === "rectangle" ? "矩形" : a.points.length === 4 ? "四点四边形" : "多边形";

// Reuse the original image resource. The thumbnail stays in source space even
// when a clinician rotates, mirrors or changes the tones of the main film.
// Detector right/bottom edges may reach the image boundary. Manual vertices
// must stay inside the original, regardless of the active display transform.
export function candidatePoints(image, box) {
  if (!box || ![box.x1,box.y1,box.x2,box.y2,image.width,image.height].every(Number.isFinite)) return null;
  const crop = (x,y) => ({x:Math.max(0,Math.min(image.width-.001,x)), y:Math.max(0,Math.min(image.height-.001,y))});
  const a = crop(box.x1,box.y1), b = crop(box.x2,box.y2);
  return a.x < b.x && a.y < b.y ? [a,b] : null;
}

function candidateCards(image, result, locked) {
  const boxes = result?.detections;
  if (!boxes?.length) return "";
  const iw = Number(image.width), ih = Number(image.height);
  return `<div class="cand-list" role="group" aria-label="AI 候选区域">${boxes.map((box,i) => {
    if (!candidatePoints(image,box)) return `<small>AI 候选 ${sequence(i)} · 无有效坐标</small>`;
    const x1 = Number(box.x1), y1 = Number(box.y1), x2 = Number(box.x2), y2 = Number(box.y2);
    const bw = x2 - x1, bh = y2 - y1;
    const vx = Math.max(0, x1 - .22*bw), vy = Math.max(0, y1 - .22*bh);
    const vw = Math.min(iw, x2 + .22*bw) - vx, vh = Math.min(ih, y2 + .22*bh) - vy;
    const from = `${Math.round(x1)},${Math.round(y1)}`, to = `${Math.round(x2)},${Math.round(y2)}`;
    return `<div class="cand-item"><button type="button" class="cand-card" data-candidate="${i}" title="在原片上查看候选 ${sequence(i)}">
      <span class="cand-crop" aria-hidden="true"><svg viewBox="${vx} ${vy} ${vw} ${vh}" preserveAspectRatio="xMidYMid meet">
        <image href="${escape(image.url)}" width="${iw}" height="${ih}"/>
        <rect x="${x1}" y="${y1}" width="${bw}" height="${bh}" vector-effect="non-scaling-stroke"/>
      </svg></span>
      <span class="cand-data"><b>AI 候选 ${sequence(i)}</b><span>分值 ${Number(box.score).toFixed(3)}</span>
        <small class="mono">${from} → ${to}</small></span>
    </button>${locked || !result.model ? "" : `<button type="button" class="cand-adopt" data-adopt-candidate="${i}"
      aria-label="用此框标注 · 候选 ${sequence(i)}">用此框标注</button>`}</div>`;
  }).join("")}</div>`;
}

function annotationShape(kind, points) {
  if (kind === "rectangle" && points.length === 2) {
    const [a,b] = points;
    return `<rect x="${Math.min(a.x,b.x)}" y="${Math.min(a.y,b.y)}" width="${Math.abs(a.x-b.x)}" height="${Math.abs(a.y-b.y)}"/>`;
  }
  if (kind === "polygon" && points.length >= 3) return `<polygon points="${pointString(points)}"/>`;
  return `<polyline points="${pointString(points)}"/>`;
}

function toolButton(name, label, attribute, text = false) {
  return `<button type="button" data-${attribute}="${name}" aria-label="${label}" title="${label}">${icon(name)}${text ? `<span>${label}</span>` : ""}</button>`;
}

export function mountViewer(container, record, {api, onUpload, onReport, reviewButton, resultsHost, onSelect, site}) {
  const signals = new AbortController();
  const listen = (event, fn, target = container, options = {}) => target.addEventListener(event, fn, {...options, signal:signals.signal});
  const find = sel => container.querySelector(sel);
  const images = () => record.images || [];
  if (!images().length) return () => {};
  const imageById = id => images().find(image => image.id === id);
  const readonly = () => record.status === "reviewed";
  const rootPath = "./api/cases/" + encodeURIComponent(record.id) + "/images/";
  const panes = {left:images()[0].id, right:images()[1]?.id};
  const views = new Map();
  let active = "left", compare = false, tool = "pan", showBoxes = true, pending = false;
  let points = [], drag = null, rectangleStart = null, preview = null;
  let draftId = null, draftAssist = null, editRevision = 0, showAnnotations = true, originalOnly = false;
  let probe = null;
  // Undo follows click order. Renaming an existing polygon keeps its saved boundary.
  function draftBoundary() {
    if (tool !== "polygon" || editRevision) return points;
    return points.length === 4 ? largestQuadrilateral(points) : null;
  }
  const currentImage = () => imageById(panes[active]);
  const paneNode = pane => find(`.film-stage[data-pane="${pane}"]`);
  const state = pane => {
    const id = panes[pane];
    if (!views.has(id)) views.set(id, newView());
    return views.get(id);
  };
  const toolButtons = tools.map(([k,v]) => toolButton(k,v,"tool",true)).join("");
  const viewButtons = [["rotate","旋转90度"],["flip","水平翻转"],["invert","反色"],["reset","重置视图"]].map(([k,v]) => toolButton(k,v,"view")).join("");
  const presetButtons = Object.entries(presets).map(([name, value]) => {
    const title = `亮度 ${value.brightness}% · 对比度 ${value.contrast}% · 反色${value.invert ? "开" : "关"}`;
    return `<button type="button" data-preset="${name}" title="${title}" aria-label="${name}，${title}">${name}</button>`;
  }).join("");
  container.innerHTML = `<section class="study-viewer" id="case-viewer" aria-label="病例阅片工作台">
    <aside class="film-strip"><div class="viewer-section-title">${icon("film")} <h2>检查影像</h2><span class="film-count"></span></div>
      <div class="film-list"></div><button type="button" class="add-film" id="viewer-upload">${icon("add")} 补充影像</button></aside>
    <div class="viewer-desk">
      <div class="view-toolbar" role="toolbar" aria-label="阅片工具"><div class="tool-group">${toolButtons}</div>
      <div class="tool-group zoom-controls">${toolButton("zoom-out","缩小","view")}<div class="zoom-readout" title="相对于整片适配尺寸的缩放比例"><small>适配倍率</small><output class="view-zoom" aria-label="适配倍率">100%</output></div>${toolButton("zoom-in","放大","view")}</div>
      <div class="tool-group view-controls">${viewButtons}</div>
      <div class="tool-group"><button type="button" id="viewer-original" title="只看原图，隐藏标注、测量和模型框" aria-pressed="false">原图</button>
      <button type="button" id="viewer-compare" title="双片对照" aria-pressed="false">${icon("compare")}<span>对照</span></button>
      <button type="button" id="viewer-help" aria-label="阅片快捷键" aria-expanded="false" aria-controls="viewer-shortcuts" title="阅片快捷键 (?)">?</button></div>
      <div id="viewer-shortcuts" role="region" aria-label="阅片快捷键" hidden>
        <strong>阅片快捷键</strong>
        <div class="shortcut-list">${[...tools.map(([,text],i) => [i+1,text]),["R","旋转"],["F","水平翻转"],["I","反色"],["O","原图"],["C","对照"],["B","候选框"],["0","重置视图"],["Esc","取消"],["?","快捷键"]].map(([key,text]) => `<span><kbd>${key}</kbd>${text}</span>`).join("")}</div>
        <p>点选影像后，滚轮以指针为中心缩放。按住 <kbd>空格</kbd> 查看原片，松开恢复。</p>
      </div></div>
      <div class="pane-selectors" hidden></div><div class="view-panes"></div>
      <form id="viewer-annotation-form" class="annotation-form" hidden>
        <label>标注名称<input name="label" required maxlength="80" placeholder="例如：近节指骨可疑骨折线" autocomplete="off"></label>
        <button type="submit" id="save-annotation">保存标注</button><button type="button" id="undo-vertex">撤回一点</button>
        <button type="button" id="cancel-annotation">取消</button>
      </form>
      <div class="tone-bar"><div class="tone-presets" role="group" aria-label="显示预设">${presetButtons}<small hidden>自定义</small></div>
      <label>亮度<input type="range" min="30" max="200" value="100" data-tone="brightness" aria-label="亮度"><output>100%</output></label>
      <label>对比度<input type="range" min="30" max="200" value="100" data-tone="contrast" aria-label="对比度"><output>100%</output></label></div>
    </div>
    <aside class="image-inspector"><div class="inspector-info"></div><div class="inspector-annotations"></div><div class="inspector-measures"></div>
      <p class="viewer-feedback" role="status" aria-live="polite" hidden></p>
      <button type="button" class="primary wide" id="viewer-report">${icon("report")} 分析与复核报告</button></aside>
  </section>`;
  const viewer = find("#case-viewer");
  for (const [key, selector] of Object.entries(shortcuts)) {
    const control = find(selector);
    if (!control) continue;
    control.setAttribute("aria-keyshortcuts", key.toUpperCase());
    control.title += ` (${key.toUpperCase()})`;
  }

  function feedback(message, error = false) {
    const el = find(".viewer-feedback");
    el.textContent = message;
    el.hidden = !message;
    el.classList.toggle("failed", error);
  }
  function drawStrip() {
    find(".film-count").textContent = images().length;
    find(".film-list").innerHTML = images().map((image, index) => `<button type="button" class="film-card" data-image-id="${escape(image.id)}"
      aria-pressed="${image.id === panes[active]}" aria-label="查看第 ${index + 1} 张 ${escape(image.filename)}">
      <span class="film-thumb"><img src="${escape(image.url)}" alt=""><b>${sequence(index)}</b></span>
      <strong>${escape(filmName(image))} · ${escape(image.projection)}</strong><small title="${escape(image.filename)}">${escape(image.filename)}</small></button>`).join("");
    const button = find("#viewer-compare");
    button.disabled = images().length < 2;
    button.title = button.disabled ? "至少需要两张影像才能对照" : "双片对照 (C)";
    button.setAttribute("aria-pressed", String(compare));
    viewer.classList.toggle("is-comparing", compare);
    find("#viewer-upload").hidden = !onUpload;
    find("#viewer-report").hidden = !onReport;
    const reportLabel = record.status === "reviewed" ? "查看复核报告" : record.status === "analyzed" ? "编写复核报告" : "开始分析";
    find("#viewer-report").innerHTML = icon("report") + " " + reportLabel;
  }
  function drawSelectors() {
    const row = find(".pane-selectors");
    row.hidden = !compare;
    if (!compare) {row.replaceChildren();return;}
    row.innerHTML = ["left","right"].map((pane, i) => `<label>${i ? "右片" : "左片"}<select id="${i ? "viewer-compare-image" : "viewer-primary-image"}" data-pick="${pane}">
      ${images().map((image, n) => `<option value="${escape(image.id)}" ${image.id === panes[pane] ? "selected" : ""}>${sequence(n)} · ${escape(image.projection)} · ${escape(image.filename)}</option>`).join("")}</select></label>`).join("");
  }
  function drawCanvases() {
    endPeek();
    clearProbe();
    find(".view-panes").innerHTML = (compare ? ["left","right"] : ["left"]).map(pane => {
      const image = imageById(panes[pane]);
      const sourceTag = escape(filmName(image));
      return `<div class="film-stage" data-pane="${pane}" data-image-id="${escape(image.id)}" tabindex="0" aria-label="${sourceTag} ${escape(image.filename)}">
        <svg class="radiograph" aria-label="影像与阅片标记" role="img"><g class="image-space">
          <image href="${escape(image.url)}" width="${Number(image.width)}" height="${Number(image.height)}"/>
          <g class="detection-boxes"${image.id === "primary" ? ' id="boxes"' : ""}></g><g class="manual-marks"></g><g class="measured-lines"></g></g></svg>
        <div class="evidence-labels" aria-hidden="true"></div>
        <div class="film-caption"><span>${sourceTag} · ${escape(image.projection)}</span><span>${escape(image.filename)}</span></div>
        <span class="canvas-hint"></span><span class="pixel-probe" aria-hidden="true" hidden></span></div>`;
    }).join("");
    for (const pane of compare ? ["left","right"] : ["left"]) { applyView(pane); drawOverlays(pane); }
  }
  function applyView(pane) {
    const stage = paneNode(pane);
    const image = imageById(panes[pane]), view = state(pane);
    const w = Number(image.width), h = Number(image.height);
    const rotated = view.rotation % 180 !== 0;
    const width = rotated ? h : w, height = rotated ? w : h;
    stage.querySelector(".radiograph").setAttribute("viewBox", `${-width/2} ${-height/2} ${width} ${height}`);
    stage.querySelector(".image-space").setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.zoom}) rotate(${view.rotation}) scale(${view.flip ? -1 : 1} 1) translate(${-w/2} ${-h/2})`);
    stage.querySelector("image").style.filter = `brightness(${view.brightness}%) contrast(${view.contrast}%) invert(${view.invert ? 1 : 0})`;
    positionLabels(stage);
  }
  // Labels live in screen space. A box's source origin can be any corner after rotation or reflection.
  function positionLabels(stage) {
    const matrix = stage.querySelector(".image-space").getScreenCTM();
    if (!matrix) return;
    // The overlay is hidden when returning from original view. The canvas still has a valid origin.
    const origin = stage.getBoundingClientRect();
    const left = origin.left + stage.clientLeft, top = origin.top + stage.clientTop;
    for (const label of stage.querySelectorAll(".evidence-labels > span")) {
      const {x, y, x2, y2} = label.dataset;
      // Measurements have one anchor (endpoint or angle vertex). Areas have four.
      const corners = x2 === undefined ? [[x,y]] : [[x,y],[x2,y],[x2,y2],[x,y2]];
      const points = corners.map(([a,b]) => new DOMPoint(Number(a), Number(b)).matrixTransform(matrix));
      label.style.left = (Math.min(...points.map(p => p.x)) - left) + "px";
      label.style.top = (Math.min(...points.map(p => p.y)) - top) + "px";
    }
    if (probe?.stage === stage) updateProbe(stage, probe);
  }
  function highlight(stage, index) {
    const nodes = [...stage.querySelectorAll("[data-candidate]")];
    if (stage.dataset.pane === active) nodes.push(...viewer.querySelectorAll(".cand-card"));
    for (const node of nodes) {
      node.classList.toggle("is-nearest", Number(node.dataset.candidate) === index);
    }
  }
  function clearProbe() {
    if (!probe) return;
    probe.stage.querySelector(".pixel-probe").hidden = true;
    highlight(probe.stage, -1);
    probe = null;
  }
  function updateProbe(stage, {clientX, clientY}) {
    const matrix = stage.querySelector(".image-space").getScreenCTM();
    if (!matrix) return clearProbe();
    const {x, y} = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    const image = imageById(stage.dataset.imageId);
    if (probe?.stage !== stage) clearProbe();
    if (!(x >= 0 && y >= 0 && x < image.width && y < image.height)) return clearProbe();
    probe = {stage, clientX, clientY};
    const hud = stage.querySelector(".pixel-probe");
    hud.textContent = `X ${Math.floor(x)} · Y ${Math.floor(y)} px`;
    hud.hidden = false;
    const boxes = filmAnalysis(record, image)?.detections || [];
    if (!showBoxes || originalOnly || !boxes.length) return;
    // Use a constant hit radius in CSS pixels. Inside a box the nearest edge wins,
    // outside it use the closest point on the box, including its corners.
    let nearest = -1, limit = 6 / Math.hypot(matrix.a, matrix.b);
    for (const [index, {x1,x2,y1,y2}] of boxes.entries()) {
      const dx = Math.max(x1 - x, 0, x - x2), dy = Math.max(y1 - y, 0, y - y2);
      const distance = dx || dy ? Math.hypot(dx,dy) : Math.min(x-x1,x2-x,y-y1,y2-y);
      if (distance < limit) { nearest = index; limit = distance; }
    }
    highlight(stage, nearest);
  }
  function drawOverlays(pane) {
    const stage = paneNode(pane), image = imageById(panes[pane]);
    const boxes = filmAnalysis(record, image)?.detections || [];
    const boxLayer = stage.querySelector(".detection-boxes");
    boxLayer.style.display = showBoxes ? "" : "none";
    boxLayer.innerHTML = boxes.map((box,i) => !candidatePoints(image,box) ? "" : `<rect data-candidate="${i}" x="${Number(box.x1)}" y="${Number(box.y1)}" width="${Number(box.x2)-Number(box.x1)}" height="${Number(box.y2)-Number(box.y1)}"><title>AI 候选 ${sequence(i)} · 定位分数 ${Number(box.score).toFixed(3)}</title></rect>`).join("");
    const drawing = annotationTool(tool) && pane === active;
    const draft = !drawing && pane === active && points.length ? [{points, draft:true}] : [];
    const annotations = showAnnotations ? image.annotations || [] : [];
    let draftPoints = draftBoundary();
    if (drawing && tool === "rectangle" && preview && points.length < 2) {
      const first = points[0] || rectangleStart?.point;
      if (first) draftPoints = [first,preview];
    }
    const draftShape = draftPoints ? annotationShape(tool,draftPoints) : points.length < 4 ? `<polyline points="${pointString(points)}"/>` : "";
    const drawingMarkup = drawing && (draftPoints?.length || points.length) ? `<g class="manual-draft">${draftShape}${(draftPoints || points).map(p=>`<circle cx="${p.x}" cy="${p.y}" r="${Math.max(.7,Math.min(image.width,image.height)/185)}"/>`).join("")}</g>` : "";
    stage.querySelector(".manual-marks").innerHTML = annotations.map(a=>`<g data-manual-id="${escape(a.id)}">${annotationShape(a.kind,a.points)}<title>${escape(a.label)}</title></g>`).join("") + drawingMarkup;
    const records = [...(image.measurements || []), ...draft];
    stage.querySelector(".measured-lines").innerHTML = records.map(m => `<g class="${m.draft ? "measure-draft" : "measure-mark"}">
      <polyline points="${pointString(m.points)}"/>${m.points.map(p => `<circle cx="${Number(p.x)}" cy="${Number(p.y)}" r="${Math.max(.6, Math.min(image.width,image.height) / 185)}"/>`).join("")}</g>`).join("");
    const marks = (image.measurements || []).map((m, i) => {
      const anchor = m.points[1];
      return `<span class="mark-label" data-x="${Number(anchor.x)}" data-y="${Number(anchor.y)}">${sequence(i)} · ${Number(m.value).toFixed(1)} ${escape(m.unit)}</span>`;
    });
    const tags = showBoxes ? boxes.map((box,i) => !candidatePoints(image,box) ? "" : `<span class="box-label" data-candidate="${i}" data-x="${Number(box.x1)}" data-y="${Number(box.y1)}" data-x2="${Number(box.x2)}" data-y2="${Number(box.y2)}">AI 候选 ${sequence(i)}</span>`) : [];
    const manual = annotations.map(a => {
      const xs = a.points.map(p => p.x), ys = a.points.map(p => p.y);
      return `<span class="manual-label" data-x="${Math.min(...xs)}" data-y="${Math.min(...ys)}" data-x2="${Math.max(...xs)}" data-y2="${Math.max(...ys)}">人工标注 · ${escape(a.label)}</span>`;
    });
    stage.querySelector(".evidence-labels").innerHTML = [...tags, ...marks, ...manual].join("");
    positionLabels(stage);
  }
  function inspector() {
    const image = currentImage();
    onSelect?.(image);
    const result = filmAnalysis(record, image);
    const boxesVisible = result?.detections?.length || (compare && ["left","right"].some(pane =>
      filmAnalysis(record, imageById(panes[pane]))?.detections?.length));
    const projection = image.projection || "未确认", quality = image.quality || "未确认";
    const locked = readonly() ? " disabled" : "";
    find(".inspector-info").innerHTML = `<div class="viewer-section-title"><h2>影像信息</h2><small>${escape(filmName(image))}</small></div>
      <p class="inspector-file" title="${escape(image.filename)}">${escape(image.filename)}<small>${Number(image.width)} × ${Number(image.height)} px · ${escape(site || record.body_part || "球节")}${onSelect ? "<br>" + signalText(result) : ""}</small></p>
      <form id="viewer-metadata"><label>投照方向<select name="projection"${locked}>${choices(projections,projection)}</select></label>
      <label>影像质量<select name="quality"${locked}>${choices(qualities,quality)}</select></label>
      ${readonly() ? "" : '<button type="submit" class="metadata-save">保存影像信息</button>'}</form>
      ${image.metadata_reviewer ? `<small class="metadata-by">核对人 · ${escape(image.metadata_reviewer)}</small>` : ""}
      ${boxesVisible ? `<label class="overlay-switch" title="显示 AI 候选框 (B)"><input type="checkbox" aria-keyshortcuts="B" id="viewer-boxes" ${showBoxes ? "checked" : ""}> 显示 AI 候选框${compare ? "（双片）" : result?.detections?.length ? ` <b>${result.detections.length}</b>` : ""}</label>` : ""}
      ${candidateCards(image, result, readonly())}`;
    const saved = image.measurements || [];
    const annotations = image.annotations || [];
    find(".inspector-annotations").innerHTML = `<div class="viewer-section-title"><h2>人工标注</h2><span class="film-count">${annotations.length}</span></div>
      ${annotations.length ? `<label class="overlay-switch"><input id="annotation-layer" type="checkbox" ${showAnnotations ? "checked" : ""}> 显示人工标注</label>
        <ul class="annotation-list">${annotations.map(a=>`<li data-annotation-id="${escape(a.id)}"><strong>${escape(a.label)}</strong>
          <small>${shapeLabel(a)} · ${escape(a.updated_by)}</small>
          ${a.ai_assist ? `<small class="assist-note">AI 辅助起稿 · 候选 ${sequence(a.ai_assist.candidate_index-1)}</small>` : ""}
          ${readonly() ? "" : `<div><button type="button" data-rename="${escape(a.id)}">修改名称</button><button type="button" data-delete-annotation="${escape(a.id)}">删除</button></div>`}</li>`).join("")}</ul>
        <a class="annotation-export" id="annotation-export" download href="${rootPath}${encodeURIComponent(image.id)}/annotations.png">导出标注 PNG</a>` :
        `<p class="measure-empty">${readonly() ? "本片无人工标注" : "选择矩形或四点四边形，在本片上标记关注区域。"}</p>`}`;
    find(".inspector-measures").innerHTML = `<div class="viewer-section-title"><h2>测量记录</h2><span class="film-count">${saved.length}</span></div>
      <div class="measurement-list">${saved.map((m,i) => `<div class="measurement-item" data-measure-id="${escape(m.id)}"><div><strong>${m.kind === "angle" ? "角度" : "距离"} ${sequence(i)}</strong>
        <b>${Number(m.value).toFixed(1)} ${escape(m.unit)}</b><small>${escape(m.created_by)}</small></div>${readonly() ? "" : `<button type="button" data-remove-measurement="${escape(m.id)}" aria-label="删除测量 ${i+1}" title="删除此测量">${icon("remove")}</button>`}</div>`).join("") || '<p class="measure-empty">本片暂无测量</p>'}</div>
      <p class="measure-unit">像素间距未标定，距离以 px 显示。</p><button id="viewer-cancel" type="button" hidden>取消本次测量</button>`;
  }
  const annotationStarted = () => annotationTool(tool) && Boolean(points.length || editRevision || draftAssist || find("#viewer-annotation-form").elements.label.value.trim());
  function syncTools() {
    const view = state(active);
    const drawing = annotationTool(tool), draftActive = annotationStarted();
    const busy = Boolean(pending || draftActive || points.length);
    for (const card of viewer.querySelectorAll(".cand-card,.cand-adopt")) card.disabled = busy;
    if (reviewButton) reviewButton.disabled = busy;
    if (resultsHost) for (const button of resultsHost.children) button.disabled = busy;
    const form = find("#viewer-annotation-form");
    form.hidden = !drawing;
    form.elements.label.disabled = pending;
    const boundary = draftBoundary();
    find("#save-annotation").disabled = pending || points.length < 2 || !boundary;
    find("#undo-vertex").disabled = pending || !points.length || editRevision > 0;
    find("#cancel-annotation").disabled = pending;
    const download = find("#annotation-export");
    if (download) download.hidden = Boolean(draftActive || pending);
    for (const b of container.querySelectorAll("button[data-tool]")) {
      b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
      b.disabled = pending || Boolean(draftActive) || (readonly() && b.dataset.tool !== "pan");
    }
    for (const b of container.querySelectorAll("[data-view=flip],[data-view=invert]")) b.setAttribute("aria-pressed", String(view[b.dataset.view]));
    find(".view-zoom").textContent = Math.round(view.zoom * 100) + "%";
    for (const input of container.querySelectorAll("[data-tone]")) {
      input.value = view[input.dataset.tone];
      input.disabled = originalOnly;
      input.nextElementSibling.textContent = input.value + "%";
    }
    const matching = !view.custom && Object.keys(presets).find(name =>
      Object.entries(presets[name]).every(([key, value]) => view[key] === value));
    for (const button of container.querySelectorAll("[data-preset]")) {
      button.setAttribute("aria-pressed", String(matching === button.dataset.preset));
      button.disabled = originalOnly;
    }
    find(".tone-presets small").hidden = Boolean(matching);
    viewer.dataset.tool = tool;
    viewer.classList.toggle("original-only",originalOnly);
    find("#viewer-original").setAttribute("aria-pressed",String(originalOnly));
    find("#viewer-original").disabled = pending || Boolean(draftActive);
    find("[data-view=invert]").disabled = originalOnly;
    for (const b of container.querySelectorAll(".overlay-switch input")) b.disabled = originalOnly || pending || Boolean(draftActive);
    for (const stage of container.querySelectorAll(".film-stage")) {
      const selected = stage.dataset.pane === active;
      stage.classList.toggle("active-pane", selected);
      const hint = !selected ? "点选此片操作" : tool === "pan" ? "拖动平移" : pending ? "正在保存…" :
        editRevision ? "修改名称后保存" : tool === "rectangle" ? ["拖出矩形或点选两个对角","点选另一个对角","填写名称后保存"][points.length] :
        tool === "polygon" ? (points.length < 4 ? `已选 ${points.length}/4 点 · 点选四个顶点后自动闭合` :
          boundary ? "四点已闭合 · 填写名称后保存" : "四点未围成有效区域 · 请撤回一点重选") :
        tool === "distance" ? `距离 · 点选${points.length ? "终点" : "起点"}` : `角度 · 点选${["第一点","顶点","第三点"][points.length] || "第三点"}`;
      stage.querySelector(".canvas-hint").textContent = hint;
    }
    find("#viewer-cancel").hidden = drawing || !points.length || pending;
    viewer.classList.toggle("viewer-saving", pending);
    for (const b of container.querySelectorAll("[data-remove-measurement],.metadata-save,#viewer-upload,#viewer-report,[data-pick],.film-card,[data-rename],[data-delete-annotation]")) b.disabled = pending || Boolean(draftActive);
    find("#viewer-compare").disabled = images().length < 2 || pending || Boolean(draftActive);
    return Boolean(draftActive);
  }
  function clearDraft() {
    points = [];draftId = null;draftAssist = null;editRevision = 0;rectangleStart = preview = null;
    find("#viewer-annotation-form").elements.label.value = "";
  }
  function startAnnotation(kind, annotation) {
    clearDraft();tool = kind;showAnnotations = true;originalOnly = false;
    draftId = annotation?.id || crypto.randomUUID();
    editRevision = annotation?.revision || 0;
    draftAssist = editRevision ? null : annotation?.ai_assist;
    points = annotation ? [...annotation.points] : [];
    find("#viewer-annotation-form").elements.label.value = annotation?.label || "";
    redraw();feedback("");
    if (annotation) find("#viewer-annotation-form").elements.label.focus();
  }
  function redraw() { drawStrip();drawSelectors();drawCanvases();inspector();syncTools(); }

  async function write(path, method, data) {
    if (pending) return false;
    pending = true;
    syncTools();
    try {
      const options = {method};
      if (data) { options.headers = {"Content-Type":"application/json"}; options.body = JSON.stringify(data); }
      const updated = await api(path, options);
      if (signals.signal.aborted || !container.isConnected) return false;
      Object.assign(record, updated);
      feedback("已保存");
      return true;
    } catch (error) {
      if (!signals.signal.aborted && container.isConnected) feedback(error.status === 409 ? error.message + " 请刷新病例后重新核对。" : error.message || "保存失败，请重试。", true);
      return false;
    } finally {
      pending = false;
      if (!signals.signal.aborted && container.isConnected) syncTools();
    }
  }

  function activate(pane) {
    if (active === pane || pending) return;
    points = [];
    drawOverlays(active);
    active = pane;
    drawStrip();inspector();syncTools();feedback("");
  }
  function choose(pane, id) {
    if (pending || !imageById(id)) return;
    const other = pane === "left" ? "right" : "left";
    if (compare && panes[other] === id) panes[other] = panes[pane];
    active = pane;panes[pane] = id;points = [];
    redraw();feedback("");
  }
  function zoomAt(view, scale, anchor) {
    const zoom = Math.min(5, Math.max(.25, view.zoom * scale));
    if (anchor) {
      const k = zoom / view.zoom;
      view.x = anchor.x + (view.x - anchor.x) * k;
      view.y = anchor.y + (view.y - anchor.y) * k;
    }
    view.zoom = zoom;
  }
  function changeView(key) {
    const view = state(active);
    if (key === "zoom-in" || key === "zoom-out") zoomAt(view, key === "zoom-in" ? 1.25 : .8);
    if (key === "rotate") {view.rotation = (view.rotation + 90) % 360;view.x = view.y = 0;}
    if (key === "flip" || key === "invert") view[key] = !view[key];
    if (key === "reset") Object.assign(view, newView());
    applyView(active);syncTools();
  }
  resultsHost?.addEventListener("click", event => {
    const button = event.target.closest("[data-result-image]");
    if (!button || button.disabled) return;
    const id = button.dataset.resultImage;
    const pane = compare && panes.right === id ? "right" : panes.left === id ? "left" : active;
    tool = "pan";
    originalOnly = false;
    showBoxes = true;
    choose(pane, id);
  }, {signal:signals.signal});
  reviewButton?.addEventListener("click", () => {
    if (reviewButton.disabled) return;
    const pane = compare && panes.right === "primary" ? "right" : "left";
    tool = "pan";
    showBoxes = true;
    originalOnly = images().length === 1 && !filmAnalysis(record, imageById("primary"))?.detections?.length;
    views.set("primary", newView());
    choose(pane, "primary");
    const stage = paneNode(pane);
    stage.scrollIntoView({block:"center"});
    stage.focus({preventScroll:true});
  }, {signal:signals.signal});
  const toPoint = (event, el) => new DOMPoint(event.clientX, event.clientY).matrixTransform(el.getScreenCTM().inverse());
  const help = find("#viewer-shortcuts");
  function showHelp(open) {
    help.hidden = !open;
    find("#viewer-help").setAttribute("aria-expanded", String(open));
  }
  function endPeek() { viewer.classList.remove("peek-original"); }
  listen("keydown", event => {
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.metaKey || event.altKey ||
        (event.shiftKey && event.key !== "?") || document.querySelector("dialog[open]") ||
        event.target.isContentEditable || event.target.closest("input,select,textarea")) return;
    const key = event.key.toLowerCase();
    if (event.code === "Space" && event.target === paneNode(active)) {
      event.preventDefault();
      if (!event.repeat && !drag && !rectangleStart) viewer.classList.add("peek-original");
      return;
    }
    if (event.repeat || viewer.classList.contains("peek-original")) return;
    if (key === "?" || (key === "escape" && !help.hidden)) {
      event.preventDefault();
      showHelp(help.hidden);
      return;
    }
    if (pending || drag || rectangleStart) return;
    let target;
    if (key === "escape") {
      if (annotationTool(tool)) target = find("#cancel-annotation");
      else if (points.length) target = find("#viewer-cancel");
      else if (tool !== "pan") target = find("button[data-tool=pan]");
    } else if (!points.length && !annotationStarted() && Object.hasOwn(shortcuts,key)) {
      target = find(shortcuts[key]);
    }
    if (!target || target.disabled) return;
    event.preventDefault();
    showHelp(false);
    target.click();
    // A tool or pane switch may replace the focused SVG's parent.
    if (!event.target.isConnected) paneNode(active)?.focus({preventScroll:true});
  });
  listen("keyup", event => { if (event.code === "Space") endPeek(); }, window);
  listen("focusout", event => {
    endPeek();
    if (!viewer.contains(event.relatedTarget)) showHelp(false);
  });
  listen("blur", endPeek, window);
  listen("visibilitychange", endPeek, document);
  const info = find(".inspector-info");
  function pointToCandidate(event) {
    const card = event.target.closest(".cand-card");
    if (!card || card.disabled || card.contains(event.relatedTarget)) return;
    const stage = paneNode(active);
    if (event.type === "pointerover" || event.type === "focusin") {
      highlight(stage, Number(card.dataset.candidate));
    } else if (probe?.stage !== stage) {
      highlight(stage, -1);
    }
  }
  for (const type of ["pointerover","pointerout","focusin","focusout"]) listen(type, pointToCandidate, info);
  listen("pointerdown", event => {
    if (!help.hidden && !event.target.closest("#viewer-help,#viewer-shortcuts")) showHelp(false);
  }, document);
  listen("wheel", event => {
    const stage = event.target.closest(".film-stage");
    if (!stage || stage !== document.activeElement || stage.dataset.pane !== active ||
        event.ctrlKey || event.metaKey || pending || drag || rectangleStart || viewer.classList.contains("peek-original")) return;
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? stage.clientHeight : 1;
    const delta = event.deltaY * unit;
    if (!delta) return;
    event.preventDefault();
    const anchor = toPoint(event, stage.querySelector(".radiograph"));
    zoomAt(state(active), Math.exp(-delta * .002), anchor);
    probe = {stage, clientX:event.clientX, clientY:event.clientY};
    applyView(active);
    find(".view-zoom").textContent = Math.round(state(active).zoom * 100) + "%";
  }, container, {passive:false});
  listen("pointerdown", event => {
    const stage = event.target.closest(".film-stage");
    if (!stage || event.button !== 0 || !event.isPrimary || pending || viewer.classList.contains("peek-original")) return;
    if (stage.dataset.pane !== active && annotationTool(tool) && syncTools()) return;
    activate(stage.dataset.pane);
    stage.focus({preventScroll:true});
    if (tool === "rectangle" && !points.length && !editRevision) {
      const point = toPoint(event,stage.querySelector(".image-space")), image = currentImage();
      if (point.x >= 0 && point.y >= 0 && point.x < image.width && point.y < image.height)
        rectangleStart = {point:{x:point.x,y:point.y}, x:event.clientX, y:event.clientY};
    }
    if (tool !== "pan") return;
    const view = state(active);
    const point = toPoint(event,stage.querySelector(".radiograph"));
    drag = {id:event.pointerId, stage, point, x:view.x, y:view.y};
    stage.setPointerCapture(event.pointerId);
  });
  listen("pointermove", event => {
    const stage = event.target.closest(".film-stage");
    if (stage && event.pointerType !== "touch" && !drag) updateProbe(stage,event);
    if (tool === "rectangle" && !pending && !editRevision && (rectangleStart || points.length === 1)) {
      if (stage?.dataset.pane === active) {
        const p = toPoint(event,stage.querySelector(".image-space")), im = currentImage();
        preview = {x:Math.max(0, Math.min(im.width - 1, p.x)), y:Math.max(0, Math.min(im.height - 1, p.y))};
        drawOverlays(active);
      }
    }
    if (!drag || drag.id !== event.pointerId) return;
    const point = toPoint(event, drag.stage.querySelector(".radiograph"));
    const view = state(active);
    view.x = drag.x + point.x - drag.point.x;
    view.y = drag.y + point.y - drag.point.y;
    if (event.pointerType !== "touch") probe = {stage:drag.stage, clientX:event.clientX, clientY:event.clientY};
    applyView(active);
  });
  listen("pointerout", event => {
    if (probe && !probe.stage.contains(event.relatedTarget)) clearProbe();
  });
  listen("lostpointercapture", () => { drag = null; });
  listen("pointercancel", () => { drag = rectangleStart = preview = null;drawOverlays(active); });
  listen("pointerup", async event => {
    const stage = event.target.closest(".film-stage");
    if (!stage || stage.dataset.pane !== active || event.button !== 0 || !event.isPrimary || pending || tool === "pan" || readonly() || editRevision || viewer.classList.contains("peek-original")) return;
    if (tool === "polygon" && points.length === 4) return;
    const image = currentImage();
    const p = toPoint(event, stage.querySelector(".image-space"));
    if (p.x < 0 || p.y < 0 || p.x >= image.width || p.y >= image.height) {
      rectangleStart = preview = null;drawOverlays(active);
      feedback("请在影像范围内取点。", true);return;
    }
    const point = {x:p.x, y:p.y};
    if (tool === "rectangle") {
      const start = rectangleStart;
      rectangleStart = preview = null;
      if (points.length === 2) return;
      if (!points.length && start && Math.hypot(event.clientX-start.x,event.clientY-start.y) > 4) points.push(start.point);
      if (points.length && (Math.abs(points[0].x-p.x) < .01 || Math.abs(points[0].y-p.y) < .01)) {
        feedback("矩形需要有宽度和高度。", true);drawOverlays(active);syncTools();return;
      }
    }
    const previous = tool === "polygon" ? points : points.slice(-1);
    if (previous.some(p => Math.hypot(point.x-p.x,point.y-p.y) < .001)) {
      feedback("请选取不同的位置。", true);return;
    }
    points.push(point);drawOverlays(active);syncTools();feedback("");
    if (annotationTool(tool)) return;
    if (points.length < (tool === "distance" ? 2 : 3)) return;
    const ok = await write(rootPath + encodeURIComponent(image.id) + "/measurements", "POST", {kind:tool, points:[...points]});
    if (signals.signal.aborted || !container.isConnected) return;
    if (ok) {points = [];redraw();}
    else {points.pop();drawOverlays(active);syncTools();}
  });
  listen("click", async event => {
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    if (button.id === "viewer-help") { showHelp(help.hidden); return; }
    if (button.dataset.preset) {
      Object.assign(state(active), presets[button.dataset.preset], {custom:false});
      applyView(active);syncTools();return;
    }
    if (button.id === "viewer-upload") return onUpload?.(record);
    if (button.id === "viewer-report") return onReport?.(record);
    if (button.dataset.view) return changeView(button.dataset.view);
    if (pending) return;
    if (button.hasAttribute("data-adopt-candidate")) {
      if (readonly() || annotationStarted() || points.length || rectangleStart || drag) return;
      const index = Number(button.dataset.adoptCandidate), image = currentImage();
      const result = filmAnalysis(record,image);
      const boundary = candidatePoints(image,result?.detections?.[index]);
      if (!boundary || !result.model) return;
      startAnnotation("rectangle", {points:boundary, label:`可疑骨折（候选 ${sequence(index)}）`,
        ai_assist:{candidate_index:index+1, model:result.model}});
      feedback("AI 辅助起稿，请核对区域与名称后保存。");
      return;
    }
    if (button.classList.contains("cand-card")) {
      if (!showBoxes || originalOnly) {
        showBoxes = true;
        originalOnly = false;
        find("#viewer-boxes").checked = true;
        for (const pane of compare ? ["left","right"] : ["left"]) drawOverlays(pane);
        syncTools();
      }
      const stage = paneNode(active);
      stage.scrollIntoView({block:"nearest"});
      stage.focus({preventScroll:true});
      highlight(stage, Number(button.dataset.candidate));
      return;
    }
    if (button.id === "viewer-original") {
      originalOnly = !originalOnly;clearDraft();tool = "pan";redraw();feedback("");return;
    }
    if (button.id === "cancel-annotation") {
      clearDraft();tool = "pan";redraw();feedback("");return;
    }
    if (button.id === "undo-vertex") {
      points.pop();if (!points.length) draftAssist = null;preview = null;drawOverlays(active);syncTools();return;
    }
    if (button.dataset.rename) {
      const a = currentImage().annotations.find(a=>a.id === button.dataset.rename);
      startAnnotation(a.kind,a);return;
    }
    if (button.dataset.deleteAnnotation) {
      const image = currentImage(), a = image.annotations.find(a=>a.id === button.dataset.deleteAnnotation);
      if (!window.confirm(`删除本片的人工标注「${a.label}」？`)) return;
      if (await write(rootPath + encodeURIComponent(image.id) + "/annotations/" + a.id + "?revision=" + a.revision,"DELETE")) redraw();
      return;
    }
    if (button.classList.contains("film-card")) return choose(active, button.dataset.imageId);
    if (button.id === "viewer-compare") {
      compare = !compare;active = "left";points = [];
      if (compare && (!panes.right || panes.right === panes.left)) panes.right = images().find(img => img.id !== panes.left).id;
      redraw();feedback("");return;
    }
    if (button.dataset.tool || button.id === "viewer-cancel") {
      if (annotationTool(button.dataset.tool)) {startAnnotation(button.dataset.tool);return;}
      if (button.dataset.tool && button.dataset.tool !== "pan") originalOnly = false;
      if (button.dataset.tool) tool = button.dataset.tool;
      points = [];drawOverlays(active);syncTools();feedback("");return;
    }
    if (button.hasAttribute("data-remove-measurement")) {
      const image = currentImage();
      if (await write(rootPath + encodeURIComponent(image.id) + "/measurements/" + encodeURIComponent(button.dataset.removeMeasurement), "DELETE")) redraw();
    }
  });
  listen("change", event => {
    const input = event.target;
    if (input.dataset.pick) return choose(input.dataset.pick, input.value);
    if (input.id === "annotation-layer") {
      showAnnotations = input.checked;
      for (const pane of compare ? ["left","right"] : ["left"]) drawOverlays(pane);
    }
    if (input.id === "viewer-boxes") {
      showBoxes = input.checked;
      highlight(paneNode(active), -1);
      for (const pane of compare ? ["left","right"] : ["left"]) drawOverlays(pane);
    }
  });
  listen("input", event => {
    const input = event.target;
    if (input.name === "label") {syncTools();return;}
    if (!input.dataset.tone) return;
    state(active)[input.dataset.tone] = Number(input.value);
    state(active).custom = true;
    applyView(active);syncTools();
  });
  listen("submit", async event => {
    if (event.target.id === "viewer-annotation-form") {
      event.preventDefault();
      if (readonly() || pending || !annotationTool(tool)) return;
      const label = event.target.elements.label.value.trim(), image = currentImage();
      if (!label) {feedback("请输入标注名称。",true);return;}
      const boundary = draftBoundary();
      if (!boundary || (tool === "rectangle" && boundary.length !== 2)) {
        feedback(tool === "polygon" ? "请选满四个顶点，围成有效的四边形。" : "请选取矩形的两个对角。",true);return;
      }
      const body = {kind:tool,label,points:boundary,revision:editRevision};
      if (draftAssist) body.ai_assist = draftAssist;
      if (await write(rootPath + encodeURIComponent(image.id) + "/annotations/" + draftId,"PUT",body)) {
        tool = "pan";clearDraft();redraw();
      }
      return;
    }
    if (event.target.id !== "viewer-metadata") return;
    event.preventDefault();
    const image = currentImage();
    const form = event.target;
    if (readonly() || pending) return;
    if (await write(rootPath + encodeURIComponent(image.id), "PATCH", {projection:form.elements.projection.value, quality:form.elements.quality.value, metadata_revision:image.metadata_revision})) redraw();
  });
  redraw();
  const resize = new ResizeObserver(() => {
    for (const stage of container.querySelectorAll(".film-stage")) positionLabels(stage);
  });
  resize.observe(find(".view-panes"));
  // A second film adds a result selector above the desk. Reserve the actual
  // header and controls, independently of scroll position and pane height.
  const toolbar = find(".view-toolbar"), toneBar = find(".tone-bar");
  function fitDesk() {
    const overhead = viewer.getBoundingClientRect().top + window.scrollY +
      toolbar.offsetHeight + toneBar.offsetHeight + 8;
    viewer.style.setProperty("--viewer-overhead", Math.ceil(overhead) + "px");
  }
  const chromeResize = new ResizeObserver(fitDesk);
  for (const node of [container.previousElementSibling, toolbar, toneBar]) {
    if (node) chromeResize.observe(node);
  }
  fitDesk();
  return () => {signals.abort();resize.disconnect();chromeResize.disconnect();endPeek();clearProbe();drag = null;};
}
