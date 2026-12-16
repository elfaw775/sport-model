import {readingGuide} from "./reading-guide.js";

const book = document.querySelector("#example-book");
const escape = value => String(value).replace(/[&<>"']/g, char => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
const imageURL = record => "../samples/" + encodeURIComponent(record.public_filename);
const title = record => record.id + " 号 · 球节" + record.projection + "片";
const findings = record => {
  const count = record.detections.length;
  return (record.screening.predicted_positive ? "整片提示可疑" : "整片未触发提示") + "，" +
    (count ? "定位到 " + count + " 处候选区域" : "未定位到候选区域");
};

const browserDemo = document.documentElement.dataset.storage === "browser";
let catalog, spec;
const requested = new URLSearchParams(location.search).getAll("detector");
const key = requested[0] ?? "v2";
const newVisit = () => key === "v3" ? "../?detector=v3#new" : "../#new";

function modelSwitch(id = "") {
  if (!catalog?.detectors.some(d => d.key === "v3" && d.experimental && d.slot_id === spec.slot_id)) return "";
  const hash = id ? "#" + encodeURIComponent(id) : "";
  return `<div class="example-models">
    <nav aria-label="切换示例定位模型">
      <a data-example-detector="v2" href="./examples.html${hash}" ${key === "v2" ? 'aria-current="page"' : ""}>默认 V2</a>
      <a data-example-detector="v3" href="./examples.html?detector=v3${hash}" ${key === "v3" ? 'aria-current="page"' : ""}>实验版 V3</a>
    </nav>
    <p>${spec.experimental ? "V3 仅供研究，尚未证明优于 V2。整片筛查沿用同一模型。" :
      "切换定位模型，对照同一张片的候选框。整片筛查保持不变。"}</p>
  </div>`;
}

async function loadReports() {
  if (requested.length > 1 || !["v2","v3"].includes(key) || (!browserDemo && key !== "v2")) {
    throw new Error("当前工作台未提供所选定位版本。");
  }
  let registry;
  if (browserDemo) {
    registry = await import("../detectors.js");
    catalog = await registry.getCatalog();
    spec = await registry.detectorForSlot("fetlock-fracture", key);
    if (spec.key !== key || Boolean(spec.experimental) !== (key === "v3")) {
      throw new Error("示例定位模型配置不一致。");
    }
  }
  // The packager versions this URL. Preserve its query even for optional V3 reports.
  const url = new URL("./example-reports.json", import.meta.url);
  if (key === "v3") url.pathname = url.pathname.replace(/reports\.json$/, "reports-v3.json");
  const response = await fetch(url);
  if (!response.ok) throw new Error("读取示例报告失败。");
  const bytes = await response.arrayBuffer();
  if (spec?.report_sha256 && await registry.sha256(bytes) !== spec.report_sha256) {
    throw new Error("示例报告校验失败，请刷新页面。");
  }
  const rows = JSON.parse(new TextDecoder().decode(bytes));
  if (!Array.isArray(rows) || rows.length !== 2 || rows[0].id !== "18" || rows[1].id !== "75") {
    throw new Error("示例病例目录不完整。");
  }
  for (const row of rows) {
    const screen = row.screening;
    if (spec && (row.model !== spec.model_id || row.threshold !== spec.threshold || row.nms_iou !== spec.nms_iou ||
        screen?.model !== catalog.screening?.model_id || screen?.threshold !== catalog.screening?.threshold)) {
      throw new Error("示例报告与模型版本或阈值不一致。");
    }
    if (!Number.isFinite(screen?.score) || screen.score < 0 || screen.score > 1 ||
        screen.predicted_positive !== (screen.score >= screen.threshold) ||
        !Number.isInteger(row.width) || row.width <= 0 || !Number.isInteger(row.height) || row.height <= 0 ||
        !Array.isArray(row.detections) || !Array.isArray(row.reference_boxes) ||
        row.detections.some(b => !Number.isFinite(b.score) || b.score < row.threshold || b.score > 1) ||
        [...row.detections, ...row.reference_boxes].some(({x1,y1,x2,y2}) =>
          ![x1,y1,x2,y2].every(Number.isFinite) || !(0 <= x1 && x1 < x2 && x2 <= row.width &&
                                                     0 <= y1 && y1 < y2 && y2 <= row.height))) {
      throw new Error("示例报告的筛查结果或区域坐标无效。");
    }
  }
  return rows;
}

function aligned(record, result) {
  const film = result.screening, expected = record.screening;
  return film.model === expected.model && film.predicted_positive === expected.predicted_positive &&
    film.threshold === expected.threshold && Math.abs(film.score - expected.score) < 0.0001 &&
    result.detections.length === record.detections.length && result.detections.every((box,i) =>
      Math.abs(box.score - record.detections[i].score) < 0.0001 &&
      ["x1","y1","x2","y2"].every(k => Math.abs(box[k] - record.detections[i][k]) < 0.1));
}

async function runExample(record, button, status) {
  button.disabled = true;
  status.dataset.state = "running";
  status.textContent = "正在核对公开原片…";
  const start = performance.now();
  try {
    const {analyzeFilm} = await import("../model-client.js");
    const {sha256, checkResult} = await import("../detectors.js");
    const response = await fetch(imageURL(record));
    if (!response.ok) throw new Error("原片读取失败");
    const blob = await response.blob();
    if (await sha256(await blob.arrayBuffer()) !== record.image_sha256) throw new Error("原片校验失败");
    const result = await analyzeFilm(blob, key, text => { status.textContent = text; });
    checkResult(spec, result, record, catalog.screening);
    const matched = aligned(record, result);
    const boxes = result.detections;
    const coords = boxes.map((b,i) => `${i+1}　(${b.x1.toFixed(3)}, ${b.y1.toFixed(3)}) → (${b.x2.toFixed(3)}, ${b.y2.toFixed(3)})　分数 ${b.score.toFixed(6)}`);
    status.textContent = [
      `实测已完成 · ${((performance.now()-start)/1000).toFixed(2)} 秒（含加载）`,
      result.model, "SHA-256 " + result.sha256,
      `整片筛查 ${result.screening.score.toPrecision(6)} · ${boxes.length ? boxes.length + " 个候选框（原图 px）" : "未定位到候选区域（0 框）"}`,
      ...coords, matched ? "与预计算结果一致" : "实测与预计算结果存在差异，请核对版本及影像。"
    ].join("\n");
    status.dataset.state = matched ? "verified" : "different";
    button.textContent = "重新实测";
  } catch (error) {
    status.dataset.state = "failed";
    status.textContent = "实测失败，未取得推理结果。上方仅为预计算报告。" + error.message;
    button.textContent = "重试本机推理";
  } finally {
    button.disabled = false;
  }
}

function index(records) {
  document.title = "快速展示 · EQUIVISION";
  book.innerHTML = `<header class="examples-heading"><h1>快速展示</h1>
    <p>这里仅展示 18 号和 75 号的预计算报告，可对照人工标注。查看报告不会写入病例。</p></header>
    ${modelSwitch()}
    <div class="example-grid">${records.map(record => `<a class="example-card" href="#${encodeURIComponent(record.id)}">
      <img src="${imageURL(record)}" alt="${escape(title(record))}">
      <div><h2>${escape(title(record))}</h2><p>${findings(record)}</p><span>查看示例报告 →</span></div></a>`).join("")}</div>
    <div class="example-actions"><a class="primary" href="${newVisit()}">用体验片新建检查 →</a></div>`;
}

function outlines(boxes, prefix, width) {
  const fontSize = Math.max(10, Math.round(width * 0.023));
  return boxes.map(({x1,y1,x2,y2}, index) => `<rect x="${x1}" y="${y1}" width="${x2-x1}" height="${y2-y1}"/>
    <text text-anchor="${index % 2 ? "end" : "start"}" x="${index % 2 ? x2 : x1}" y="${Math.max(fontSize,y1-fontSize*0.3)}" font-size="${fontSize}">${prefix} ${index+1}</text>`).join("");
}

function report(record) {
  document.title = title(record) + " · EQUIVISION 示例报告";
  const aiCount = record.detections.length, referenceCount = record.reference_boxes.length;
  const comparison = `<div class="comparison"><h3>对照解读</h3><p>${referenceCount
    ? `研究数据集标注了 ${referenceCount} 处区域。` + (aiCount ? "开启参考框，对照候选框的位置与范围。" : "本次定位未标出这些区域，请打开参考框核对原片。")
    : "研究数据集在这张片上没有区域标注。"} 结果仅供研究参考。</p></div>`;
  book.innerHTML = `<header class="examples-heading"><a href="#">← 全部示例病例</a>
    <h1>${escape(title(record))}</h1><p>快速展示 · 只读预计算报告 · 研究样片 ${escape(record.public_filename)} · ${record.width} × ${record.height} px</p></header>
    ${modelSwitch(record.id)}
    <div class="example-report"><section class="example-film"><figure class="example-figure">
      <svg class="radiograph" viewBox="0 0 ${record.width} ${record.height}" role="img" aria-label="${escape(title(record))}及所选区域">
        <image href="${imageURL(record)}" width="${record.width}" height="${record.height}"/>
        <g id="example-ai">${outlines(record.detections,"AI",record.width)}</g>
        <g id="example-reference" visibility="hidden">${outlines(record.reference_boxes,"参考",record.width)}</g></svg></figure>
      <div class="example-actions layer-switches"><label><input type="checkbox" data-toggle="example-ai" ${aiCount ? "checked" : "disabled"}> AI 候选框（${aiCount}）</label>
        <label><input type="checkbox" data-toggle="example-reference" ${referenceCount ? "" : "disabled"}> 数据集参考框（${referenceCount}）</label></div></section>
    <section class="card example-findings"><h2>预计算报告</h2>
      ${readingGuide(record, escape, false, comparison)}
      ${browserDemo ? `<div class="local-run"><button id="run-example" class="primary">在本机浏览器实测推理</button>
        <output id="live-result" role="status">仅在点击后加载模型。首次运行约需 ${((catalog.screening_bytes + spec.bytes + catalog.runtime_bytes) / 1e6).toFixed(1)} MB，不写入病例。</output></div>` : ""}
      <div class="example-actions"><a href="${newVisit()}">选择体验片，亲自分析 →</a></div></section></div>`;
  if (spec) book.querySelector(".model-version b").textContent = spec.experimental ? "定位模型 · 实验版 V3" : "定位模型 · 默认 V2";
  const run = book.querySelector("#run-example");
  if (run) run.onclick = () => runExample(record, run, book.querySelector("#live-result"));
  for (const toggle of book.querySelectorAll("[data-toggle]")) {
    toggle.onchange = () => document.getElementById(toggle.dataset.toggle).setAttribute("visibility", toggle.checked ? "visible" : "hidden");
  }
}

try {
  const records = await loadReports();
  if (key === "v3") document.querySelector(".examples-return").href = newVisit();
  const render = () => {
    const record = records.find(item => item.id === location.hash.slice(1));
    if (record) report(record); else index(records);
  };
  window.addEventListener("hashchange", () => { render(); book.focus({preventScroll:true}); window.scrollTo(0,0); });
  render();
} catch (error) {
  book.innerHTML = '<h1>示例报告暂时无法载入</h1><p>' + escape(error.message || "请检查网络后重试。") + '</p><a href="./examples.html">返回默认示例</a> <button class="secondary">重新载入</button>';
  book.querySelector("button").onclick = () => location.reload();
}
