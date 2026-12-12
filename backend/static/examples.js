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
const key = new URL(location.href).searchParams.get("detector") || "v2";
let catalog, spec;
const newVisit = () => spec?.experimental ? `../?detector=${spec.key}#new` : "../#new";
function versions(id = "") {
  if (!catalog || catalog.detectors.length < 2) return "";
  return `<nav class="version-links" aria-label="定位模型">${catalog.detectors.map(d =>
    `<a class="${d.experimental ? "experimental" : ""}" href="?detector=${d.key}#${id}"
      ${d.key === key ? 'aria-current="page"' : ""}>${escape(d.label)}</a>`).join("")}</nav>`;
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
    checkResult(spec, result);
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
  document.title = "只读示例病例 · EQUIVISION";
  book.innerHTML = `<header class="examples-heading"><h1>只读示例病例</h1>
    <p>选择一张运动马球节 X 线片，直接查看已生成的模型报告，或将模型候选框与研究数据集的原有标注对照。</p>${versions()}</header>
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
    <h1>${escape(title(record))}</h1><p>只读示例报告 · 研究样片 ${escape(record.public_filename)} · ${record.width} × ${record.height} px</p>${versions(record.id)}</header>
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
  const run = book.querySelector("#run-example");
  if (run) run.onclick = () => runExample(record, run, book.querySelector("#live-result"));
  for (const toggle of book.querySelectorAll("[data-toggle]")) {
    toggle.onchange = () => document.getElementById(toggle.dataset.toggle).setAttribute("visibility", toggle.checked ? "visible" : "hidden");
  }
}

try {
  if (browserDemo) {
    const registry = await import("../detectors.js");
    catalog = await registry.getCatalog();
    spec = await registry.detector(key);
  } else if (key !== "v2") throw new Error("当前服务仅提供现役 V2。");
  const response = await fetch(spec?.experimental ? `./example-reports-${spec.key}.json` : "./example-reports.json");
  if (!response.ok) throw new Error();
  const records = await response.json();
  if (spec && records.some(r => r.model !== spec.model_id || r.threshold !== spec.threshold)) {
    throw new Error("示例与定位器版本不一致。");
  }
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
