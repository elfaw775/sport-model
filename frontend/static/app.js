import "./winter.js";
import { bindViews } from "./projection-fields.js";
import { horseField, bindHorse } from "./horse-picker.js";
import { mountViewer } from "./viewer.js";
import { mountArchiveImages } from "./archive-images.js";
import { modelPicker, caseSlotId } from "./model-picker.js";
import { bindSummary, filmAnalysis, reportResults, resultStrip, reviewResultKeys, reviewResultLabels, signalText } from "./study-results.js";

const page = document.querySelector("#page");
const browserDemo = document.documentElement.dataset.storage === "browser";
const byId = (id) => document.getElementById(id);
const escapeHTML = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
const icon = (name) => '<svg aria-hidden="true"><use href="#' + name + '"/></svg>';
const statusNames = {registered:"仅登记",uploaded:"待分析", analyzed:"待复核", reviewed:"已复核"};
const statusBadge = (status) => '<span class="badge ' + (status in statusNames ? status : "") + '">' + escapeHTML(statusNames[status]) + '</span>';
const dateText = (value) => value ? new Intl.DateTimeFormat("zh-CN",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Shanghai",hour12:false}).format(new Date(value)) : "—";
const casePath = (id) => "./api/cases/" + encodeURIComponent(id);
const caseLink = (id) => "#case/" + encodeURIComponent(id);
const json = (data) => ({method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
let user = null;
let revision = 0;
let noticeTimer;
let loginOptions = {};
let unmountViewer;

const catalog = browserDemo ? await (await import("../detectors.js")).getCatalog()
  : await api("./api/model-catalog").catch(() => null);
const slots = catalog?.slots ?? [];
const exams = modelPicker(Array.isArray(slots) ? slots : [], catalog, escapeHTML);

function downloadSize(key) {
  const mb = bytes => (bytes / 1000000).toFixed(1) + " MB";
  const spec = catalog.detectors.find(d => d.key === key);
  if (!spec) return "";
  return `首次下载约 ${mb(catalog.screening_bytes + spec.bytes)} 权重，另需 ${mb(catalog.runtime_bytes)} 运行时。`;
}

// Keep this file shared with FastAPI. Only Pages has a model cache to manage.
function modelTools() {
  if (!browserDemo || !catalog.pack) return "";
  return `<div class="model-tools">
    <button type="button" class="text-button" data-import title="选择团队提供的 ${escapeHTML(catalog.pack.name)}，无需解压">导入离线模型包</button>
    <input type="file" accept=".zip" aria-label="选择离线模型包" hidden>
    <button type="button" class="text-button" data-stop hidden>停止下载</button>
    <small role="status"></small></div>`;
}

function bindModelTools(form, host = form) {
  const tools = host.querySelector(".model-tools");
  if (!tools) return;
  const open = tools.querySelector("[data-import]");
  const file = tools.querySelector("input");
  const status = tools.querySelector("small");
  const submit = form.querySelector('[type="submit"]');
  open.onclick = () => file.click();
  file.onchange = async () => {
    const selected = file.files[0];
    if (!selected) return;
    file.value = "";
    const controls = [open,submit,form.querySelector("#prepare-models")].filter(button => button && !button.disabled);
    for (const button of controls) button.disabled = true;
    const show = text => { status.textContent = text; };
    show("正在读取模型包…");
    try {
      const {importModelPack} = await import("../model-pack.js");
      await importModelPack(selected, catalog.pack, show);
      const error = form.querySelector(".error");
      if (host !== form && error) error.hidden = true;
      show("导入完成，模型已保存在此浏览器。");
    } catch (error) {
      show(error.name === "QuotaExceededError" ? "浏览器空间不足，请释放磁盘空间后重试。" : error.message);
    } finally {
      for (const button of controls) button.disabled = false;
    }
  };
}

async function prepareLocal(form, key, update) {
  const {prepareModels, stopPreparation} = await import("../model-client.js");
  const host = form.closest("#analysis-summary") || form;
  const stop = host.querySelector("[data-stop]");
  const onStop = () => stopPreparation();
  const hint = host.querySelector(".model-tools small");
  const open = host.querySelector("[data-import]");
  if (stop) {
    stop.hidden = false;
    hint.textContent = "每轮最多准备 3 分钟，超时自动重试一次。";
    open.hidden = true;
    stop.onclick = onStop;
  }
  try {
    await prepareModels(update, key);
  } finally {
    if (stop && stop.onclick === onStop) {
      stop.hidden = true;
      hint.textContent = "";
      open.hidden = false;
      stop.onclick = null;
    }
  }
}

function consumeSelection() {
  const url = new URL(location.href);
  const preferred = url.searchParams.get("detector");
  if (preferred !== null) {
    url.searchParams.delete("detector");
    history.replaceState(null, "", url);
  }
  return preferred;
}

function notify(message) {
  clearTimeout(noticeTimer);
  byId("toast").textContent = message;
  noticeTimer = setTimeout(() => { byId("toast").textContent = ""; }, 3800);
}

async function api(path, options = {}) {
  // A stale tab must not send case edits or logout to the newly selected
  // browser workspace. This marker never enters the FastAPI deployment.
  if (browserDemo && user) {
    const headers = new Headers(options.headers);
    headers.set("X-Equivision-Workspace", user.username);
    options = {...options,headers};
  }
  const response = await fetch(path, {cache:"no-store", ...options});
  const data = await response.json().catch(() => null);
  if (response.ok) return data;
  if (response.status === 401 && user) {
    user = null;
    render();
    notify("登录已过期，请重新登录。");
  }
  const detail = typeof data?.detail === "string" ? data.detail : (response.status === 422 ? "请检查就诊字段、投照方向及图片格式。" : "");
  throw Object.assign(new Error(detail || ("请求未完成（" + response.status + "）")), {status:response.status});
}

function formatError(error) {
  if (error.name === "TimeoutError" || /^signal timed out\.?$/i.test(error.message)) {
    return "请求超时，请刷新页面后重试。";
  }
  return error instanceof TypeError ? "无法连接工作台，请检查服务后重试。" : error.message;
}

function heading(title, desc, action = "") {
  return `<div class="heading"><div><h1>${title}</h1><p class="sub">${desc}</p></div>${action}</div>`;
}

function action(form, pending, run) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (form.getAttribute("aria-busy") === "true") return;
    const ticket = revision;
    const error = form.querySelector(".error");
    if (error) error.hidden = true;
    const button = form.querySelector('button[type="submit"]');
    const oldText = button.innerHTML;
    button.disabled = true;
    form.setAttribute("aria-busy","true");
    button.textContent = pending;
    try {
      await run(() => ticket === revision);
    } catch (error) {
      if (ticket === revision) {
        let output=form.querySelector(".error");
        if(!output){output=document.createElement("p");output.className="error";output.setAttribute("role","alert");form.append(output);}
        output.hidden=false;output.textContent=formatError(error);
      }
    } finally {
      form.removeAttribute("aria-busy");
      button.disabled = false;
      button.innerHTML = oldText;
    }
  });
}

function login() {
  const ticket = revision;
  byId("crumb").textContent = "登录";
  const members = Object.entries(loginOptions);
  const usernameField = members.length
    ? '<select name="username" autocomplete="username" required><option value="">请选择成员账号</option>' +
      members.map(([account,name]) => '<option value="' + escapeHTML(account) + '">' + escapeHTML(name) + ' · ' + escapeHTML(account) + '</option>').join("") + '</select>'
    : '<input name="username" autocomplete="username" required placeholder="请输入账号">';
  page.innerHTML = `<div class="login-grid">
    <section class="login-film">
      <winter-paddock variant="cover"></winter-paddock>
      <div class="cover-title">
        <span lang="en">EQUIVISION<span class="dot">.</span></span>
        <h1>运动马影像工作台</h1>
        <p>球节 X 线影像筛查与骨折定位</p>
      </div>
      <figure class="login-cross-film" aria-label="公开示例 18 号球节正位 X 线片">
        <svg class="radiograph xr" viewBox="0 0 257 462" preserveAspectRatio="xMidYMid meet" role="img" aria-label="公开示例 18 号球节正位 X 线原片">
          <image href="./samples/XR-018.jpg" width="257" height="462"/>
          <g class="ov-ref" aria-hidden="true"></g>
          <g class="ov-ai" aria-hidden="true"></g>
        </svg>
        <figcaption class="login-film-bar">
          <div class="login-film-caption">
            <span class="mono">XR-018<span> · 预计算</span></span>
            <span class="login-layer-hint">读取中…</span>
          </div>
          <div class="login-film-toggles" role="group" aria-label="示例图层开关" hidden>
            <button type="button" class="login-tog ai" data-layer="ai" aria-pressed="false"><i aria-hidden="true"></i>AI<span>候选</span><b></b></button>
            <button type="button" class="login-tog ref" data-layer="ref" aria-pressed="false"><i aria-hidden="true"></i>参考<b></b></button>
          </div>
        </figcaption>
      </figure>
      <div class="login-night-foot">
        <a class="login-example-link" href="./static/examples.html">快速展示 · 2 份预计算报告 ${icon("arrow")}</a>
      </div>
    </section>
    <section class="card login-card">
      <p class="paper-kicker mono">EQUIVISION · RESEARCH WORKBENCH</p>
      <div class="login-card-brand"><span class="tile-icon">${icon("mark")}</span><div><strong>运动马研究中心</strong><small>影像辅助诊疗工作台</small></div></div>
      ${browserDemo ? `<form id="demo-entry-form" aria-describedby="demo-entry-description"><button class="primary wide" type="submit">一键进入本机演示 ${icon("arrow")}</button><p id="demo-entry-description" class="sub">仅保存在此浏览器，不用于诊断。与成员演示记录分开，请勿上传真实病例。</p>${errorBox}</form>` : ""}
      <h2>成员登录</h2>
      <p class="sub">${browserDemo ? "病例保存在本机浏览器，演示账号共享记录。" : "复核报告将使用登录成员姓名签署。"}</p>
      <form id="login-form"><label>账号${usernameField}</label><label>密码<input name="password" type="password" autocomplete="current-password" required placeholder="请输入密码"></label><p class="error" role="alert" hidden></p><button class="${browserDemo ? "outline" : "primary"} wide" type="submit">登录工作台 ${icon("arrow")}</button></form>
      ${members.length ? '<p class="credentials">团队试用密码：小写拼音账号后加 <code>sportsHorse</code>，注意大写 H。<br>' + (browserDemo ? '<a href="./legacy/">查看旧版检测记录</a>' : '四位成员共享就诊记录，复核按登录姓名署名。') + '</p>' : ''}
    </section></div>`;
  const crossFilm = page.querySelector(".login-cross-film");
  const svgImage = crossFilm?.querySelector("image");
  if (crossFilm && svgImage) {
    svgImage.addEventListener("error", () => {
      if (ticket === revision && crossFilm.isConnected) crossFilm.hidden = true;
    }, {once:true});
    const controls = crossFilm.querySelector(".login-film-toggles");
    const hint = crossFilm.querySelector(".login-layer-hint");
    const setLayer = (button, enabled) => {
      crossFilm.classList.toggle("show-" + button.dataset.layer, enabled);
      button.setAttribute("aria-pressed", String(enabled));
      const name = button.dataset.layer === "ai" ? "AI 候选框" : "数据集参考框";
      button.title = "点击切换框 · " + (enabled ? "隐藏" : "显示") + name;
    };
    fetch(new URL("./example-reports.json", import.meta.url))
      .then(response => response.ok ? response.json() : null)
      .then(items => {
        if (ticket !== revision || !crossFilm.isConnected) return;
        const sample = Array.isArray(items) && items.find(item => String(item.id) === "18" || item.public_filename === "XR-018.jpg");
        if (!sample?.detections?.length || !sample.reference_boxes?.length) {
          hint.textContent = "框不可用";
          return;
        }
        const svg = crossFilm.querySelector("svg.xr");
        const w = Number(sample.width) || 257, h = Number(sample.height) || 462;
        svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
        svgImage.setAttribute("width", String(w));
        svgImage.setAttribute("height", String(h));
        for (const [layer, boxes, name] of [["ai", sample.detections, "AI 候选框"], ["ref", sample.reference_boxes, "数据集参考框"]]) {
          crossFilm.querySelector(".ov-" + layer).innerHTML = boxes.map(box => {
            const x = Number(box.x1), y = Number(box.y1), bw = Number(box.x2) - x, bh = Number(box.y2) - y;
            return `<rect x="${x}" y="${y}" width="${bw}" height="${bh}"/>`;
          }).join("");
          const button = controls.querySelector("." + layer);
          button.querySelector("b").textContent = boxes.length;
          button.setAttribute("aria-label", name + " " + boxes.length);
          setLayer(button, true);
        }
        hint.textContent = "点击切换框";
        controls.hidden = false;
      })
      .catch(() => { hint.textContent = "框不可用"; });
    controls.addEventListener("click", event => {
      const btn = event.target.closest(".login-tog");
      if (btn) setLayer(btn, btn.getAttribute("aria-pressed") !== "true");
    });
  }
  const signIn = async (route, options, active) => {
    await api(route,options);
    const identity = await api("./api/me");
    if (active()) {
      user = identity;
      Object.assign(dashboardState, {query:"", filter:"all", verdict:"all", horseId:null, page:1});
      uploadMessage = null;
      if (!location.hash) history.replaceState(null, "", "#new");
      render();
    }
  };
  const form = byId("login-form");
  action(form,"正在登录…",active => signIn("./api/login",json(Object.fromEntries(new FormData(form))),active));
  const demo = byId("demo-entry-form");
  if (demo) action(demo,"正在进入演示…",active => signIn("./api/demo-entry",{method:"POST"},active));
}

const escape = escapeHTML;
const dialog = byId("record-dialog");
const errorBox = '<p class="error" role="alert" hidden></p>';
const dashboardState = {query:"", filter:"all", verdict:"all", horseId:null, page:1};
const verdicts = {fracture_seen:"见骨折", no_fracture:"未见骨折", uncertain:"不确定"};
const verdictLabel = record => record.status === "reviewed" ? verdicts[record.report?.verdict] || "" : "";
const followLink = id => "#new?followup=" + encodeURIComponent(id);
const pickerOptions = {api,escape,dateText};
let uploadMessage = null;
const stateNames = {all:"全部状态",active:"未归档",archived:"已归档",registered:"仅登记",uploaded:"待分析",analyzed:"待复核",reviewed:"已复核"};
const archiveBadge = record => `<span class="badge ${record.archived_at ? "filed" : "open"}">${record.archived_at ? "已归档" : "未归档"}</span>`;
const newLink = '<a class="primary" href="#new" id="new-visit">' + icon("plus") + '新建检查</a>';

function visitFields(record={}) {
  return `${horseField(record.id ? "edit" : "manual",escape,record.horse_name)}
    <label>就诊备注 <span class="optional">选填</span><textarea name="comment" rows="4" maxlength="4000" placeholder="记录就诊原因、观察或后续安排">${escape(record.comment)}</textarea></label>`;
}
const projectionOptions = '<option value="">请选择投照方向</option><option>正位</option><option>侧位</option><option>斜位</option><option>正位+侧位</option><option>正位+斜位</option><option>其他</option>';
const viewFields = `<div class="view-list"><label class="view-row">
  <span class="view-name">投照方向</span>
  <select name="projection" required>${projectionOptions}</select>
  <small aria-live="polite">上传后逐张识别正位和侧位，可手动修改</small>
</label></div>`;
const fileTypes = "image/png,image/jpeg,image/webp";
const stages = ["上传影像", "模型分析", "查看结果", "人工复核", "确认复核", "病例归档"];
let previewURL = "";

function progressBar(current) {
  const next = stages[current + 1];
  const dots = stages.map((label, index) => {
    const state = index < current ? "done" : index === current ? "current" : "todo";
    return `<span class="flow-pip ${state}" title="${index + 1}. ${label}"></span>`;
  }).join("");
  return `<div class="flow-progress" aria-label="影像检查流程">
    <div class="flow-meta">
      <span class="flow-badge">${stages[current] ? (current + 1) + " / " + stages.length : "完成"}</span>
      <strong aria-current="step">${stages[current] ? stages[current] : "已归档"}</strong>
      ${next ? `<span class="flow-next">下一步 · ${next}</span>` : ""}
    </div>
    <div class="flow-track" aria-hidden="true">${dots}</div>
  </div>`;
}

function clearPreview() {
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = "";
}

function imageFields(analyzed) {
  return `<div class="file-field"><span class="file-symbol">${icon("upload")}</span><div><strong class="file-title">选择或拖入影像</strong><small>可多选 · JPG / PNG / WebP · 每张最多 10 MB</small></div>
    <input type="file" name="image" aria-label="补充影像文件" accept="${fileTypes}" multiple required></div>
    <div class="upload-options">${viewFields}
    <label class="check"><input type="checkbox" name="quality_confirmed" value="true" required>我已确认影像清晰，且属于同一次检查。</label>
    <small class="dim">${analyzed ? "本次分析已完成，补片仅供对照，不会自动分析。" : "开始分析后，模型将逐张筛查并定位候选区域。"}</small></div>`;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  return bytes >= 1048576 ? (bytes / 1048576).toFixed(2) + " MB" : Math.max(1, Math.round(bytes / 1024)) + " KB";
}

function wireImages(form) {
  const input = form.elements.image;
  const preview = form.querySelector("#image-preview");
  const dropZone = preview?.closest(".image-drop");
  const metaOut = form.querySelector("#file-meta");
  if (dropZone) {
    let dragDepth = 0;
    dropZone.addEventListener("dragenter", () => { dragDepth++; dropZone.classList.add("is-dragover"); });
    dropZone.addEventListener("dragleave", () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) dropZone.classList.remove("is-dragover"); });
    dropZone.addEventListener("drop", () => { dragDepth = 0; dropZone.classList.remove("is-dragover"); });
  }
  preview?.addEventListener("load", () => {
    if (!metaOut || dropZone?.classList.contains("is-hover-preview")) return;
    const file = input.files[0];
    if (file && preview.naturalWidth > 0) {
      metaOut.textContent = `${preview.naturalWidth} × ${preview.naturalHeight} px · ${formatBytes(file.size)}`;
      metaOut.hidden = false;
    }
  });
  preview?.addEventListener("error", () => {
    if (!input.files.length || !preview.hasAttribute("src") || dropZone?.classList.contains("is-hover-preview")) return;
    preview.hidden = true;
    dropZone?.classList.remove("has-preview");
    if (metaOut) { metaOut.textContent = ""; metaOut.hidden = true; }
    input.setCustomValidity("无法读取所选主图，请重新选择 JPG、PNG 或 WebP 影像。");
    form.querySelector(".file-title").textContent = input.validationMessage;
  });
  input.addEventListener("change", () => {
    const files = Array.from(input.files);
    const file = files[0];
    const tooLarge = files.some(item => item.size > 10 * 1024 * 1024);
    input.setCustomValidity(tooLarge ? "每张影像最多 10 MB，请重新选择。" : "");
    const title = form.querySelector(".file-title");
    title.textContent = file ? file.name + (files.length > 1 ? " 等 " + files.length + " 张" : "") : "尚未选择影像";
    if (metaOut) { metaOut.textContent = ""; metaOut.hidden = true; }
    if (preview) {
      clearPreview();
      dropZone?.classList.remove("is-hover-preview");
      dropZone?.classList.toggle("has-preview", Boolean(file) && !tooLarge);
      preview.hidden = !file || tooLarge;
      if (preview.hidden) preview.removeAttribute("src");
      else {
        previewURL = URL.createObjectURL(file);
        preview.src = previewURL;
      }
      if (tooLarge) input.reportValidity();
    }
  });
}

function imagePayload(file, projection, quality, slotId) {
  const payload = new FormData();
  payload.set("slot_id", slotId);
  payload.set("image", file);
  payload.set("projection", projection);
  payload.set("quality_confirmed", String(quality));
  return payload;
}

async function attachFiles(record, files, projections, quality) {
  for (const [index, file] of files.entries()) {
    try {
      await api(casePath(record.id) + "/images", {method:"POST", body:imagePayload(file, projections[index], quality, caseSlotId(record))});
    } catch (error) {
      return `未上传 ${files.length - index} 张影像。${file.name}：${formatError(error)}。请从“补充影像”重试。`;
    }
  }
  return "";
}

// This control belongs to the signed-in intake form. Browsing never selects a film.
function bindSampleReel(form) {
  const panel = form.querySelector("#sample-reel");
  const strip = panel.querySelector(".sample-picker");
  const before = panel.querySelector(".sample-prev");
  const after = panel.querySelector(".sample-next");
  function updateArrows() {
    before.disabled = strip.scrollLeft <= 1;
    after.disabled = strip.scrollLeft + strip.clientWidth >= strip.scrollWidth - 1;
  }
  panel.addEventListener("keydown", event => {
    const item = event.target.closest("[data-sample]");
    if (!item || event.altKey || event.metaKey || event.ctrlKey) return;
    const next = {ArrowLeft:item.previousElementSibling, ArrowRight:item.nextElementSibling,
      Home:strip.firstElementChild, End:strip.lastElementChild}[event.key];
    if (next) {
      event.preventDefault();
      next.focus();
      next.scrollIntoView({block:"nearest", inline:"nearest"});
    }
  });
  function step(direction) {
    const [a,b] = strip.children;
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth";
    strip.scrollBy({left:direction * (b.offsetLeft - a.offsetLeft), behavior});
  }
  before.onclick = () => step(-1);
  after.onclick = () => step(1);
  updateArrows();
  strip.addEventListener("scroll", updateArrows, {passive:true});
  new ResizeObserver(updateArrows).observe(strip);
  // Let touch screens scroll natively. Capture a mouse drag only after it leaves click tolerance.
  let drag;
  strip.addEventListener("pointerdown", event => {
    if (event.pointerType === "mouse" && event.button === 0) {
      drag = {id:event.pointerId, x:event.clientX, left:strip.scrollLeft};
    }
  });
  strip.addEventListener("pointermove", event => {
    if (event.pointerId !== drag?.id || !(event.buttons & 1)) return;
    const dx = event.clientX - drag.x;
    if (!strip.hasPointerCapture(event.pointerId)) {
      if (Math.abs(dx) < 5) return;
      strip.setPointerCapture(event.pointerId);
    }
    strip.scrollLeft = drag.left - dx;
  });
  strip.onpointerup = strip.onpointercancel = strip.onlostpointercapture = () => { drag = null; };
  // Leave horizontal trackpad gestures, zoom and page scrolling at either end native.
  strip.addEventListener("wheel", event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return;
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? strip.clientWidth : 1;
    const x = strip.scrollLeft;
    strip.scrollLeft += event.deltaY * scale;
    if (strip.scrollLeft !== x) event.preventDefault();
  }, {passive:false});
}

function createVisit(followUp = null) {
  const selected = consumeSelection();
  const featured = [
    {id:16, file:"XR-014.jpg", alias:"16-侧位.jpg", projection:"侧位"},
    {id:23, file:"XR-027.jpg", alias:"23-LF-正位.jpg", projection:"正位", caption:"左前正位"},
    {id:56, file:"XR-057.jpg", projection:"正位"},
    {id:8, file:"XR-083.jpg", projection:"侧位", caption:"右前侧位"},
  ];
  const sampleChoices = featured.map(({id, file, alias, projection, caption}) => `
    <button type="button" class="sample-choice" data-id="${id}" data-sample="${alias || file}" data-projection="${projection}" aria-pressed="false">
      <img draggable="false" decoding="async" alt="" src="./api/demo-images/${file}">
      <span><strong>${id} 号</strong><small>${caption || projection}</small></span>
    </button>`).join("");
  // Decoration loads separately so it cannot hold up the intake form.
  import("./frost.js").catch(() => {});
  const frost = '<frost-crystals aria-hidden="true"></frost-crystals>';
  page.innerHTML = heading("新建检查", "选择体验样片或上传 X 线原片。", frost) + progressBar(0) + `
    <form class="card intake" id="visit-form">
      <section class="intake-image"><div class="panel-title sample-header"><div><h2>检查影像</h2><small>同次检查可上传多张，逐张分析</small></div>
        <button type="button" class="secondary" id="draw-sample">${icon("image")}<span>随机抽取样片</span></button></div>
        <div class="image-drop">
          <winter-paddock variant="upload"></winter-paddock>
          <img id="image-preview" alt="所选主图预览" hidden>
          <div class="drop-prompt"><span class="drop-icon">${icon("upload")}</span><strong>选择或拖入 X 线片</strong><span>支持多张 · JPG / PNG / WebP · 每张 10 MB 以内</span></div>
          <div class="hover-preview-tag" aria-hidden="true">仅预览 · 点击样片选入</div>
          <div class="preview-hint">点击重新选择影像</div>
          <input id="image-file" type="file" name="image" aria-label="选择检查影像" accept="${fileTypes}" multiple required>
        </div>
        <div class="file-status">${icon("image")}<span class="file-title" aria-live="polite">尚未选择影像</span><span class="file-meta mono" id="file-meta" hidden></span>
          <button type="button" class="text-button" id="clear-image" hidden>清除所选影像</button></div>
        <section id="featured-samples" aria-labelledby="sample-title">
          <div class="sample-picker-head">
            <h3 id="sample-title">${icon("image")}体验样片</h3>
            <a id="quick-examples" href="./static/examples.html" target="_blank" rel="noopener">快速展示 · 2 份预计算报告 ↗</a></div>
          <div id="sample-reel">
            <button type="button" class="sample-prev" aria-label="向前滚动样片"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m15 5-7 7 7 7"/></svg></button>
            <div class="sample-picker" role="group" aria-label="球节体验样片">${sampleChoices}</div>
            <button type="button" class="sample-next" aria-label="向后滚动样片"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg></button>
          </div>
        </section>
      </section>
      <section class="intake-settings"><h2>检查信息</h2>
        ${horseField("intake",escape,followUp?.horse_name)}
        ${viewFields}
        ${exams.fields()}
        <div data-detectors></div>
        ${browserDemo ? `<div class="model-preflight"><button type="button" class="text-button" id="prepare-models">提前准备模型</button><small role="status"></small>${modelTools()}</div>` : ""}
        <label class="check"><input type="checkbox" name="quality_confirmed" value="true" required>已核对马匹和影像清晰度，多张片来自同一次检查</label>
        ${errorBox}<button class="primary wide" type="submit"><span>上传影像</span> ${icon("arrow")}</button>
      </section>
    </form>
    <footer class="intake-foot"><span>暂时没有影像？ <a id="manual-visit" href="#manual">手动登记就诊</a></span><a href="#dashboard">${icon("book")} 查找历史记录</a></footer>`;
  const form = byId("visit-form");
  const horse = bindHorse(form,{...pickerOptions,followUp});
  const prepare = byId("prepare-models");
  bindModelTools(form);
  const priorSlot = followUp && exams.find(followUp);
  if (exams.available(priorSlot)) form.elements.anatomical_site.value = priorSlot.site;
  const scope = exams.bind(form, selected, siteChanged => {
    if (siteChanged) {
      if (currentSample || request) input.value = "";
      input.dispatchEvent(new Event("change"));
    }
    refreshModels();
    refreshSamples();
  });
  function refreshModels() {
    if (!prepare) return;
    const status = prepare.nextElementSibling;
    prepare.disabled = !scope.current();
    prepare.textContent = "提前准备模型";
    const key = scope.current() && scope.read().key;
    status.textContent = key ? "所有影像均在本机实时推理。" + downloadSize(key) : "";
    byId("quick-examples").href = "./static/examples.html" + (key === "v3" ? "?detector=v3" : "");
  }
  if (prepare) {
    const status = prepare.nextElementSibling;
    prepare.onclick = async () => {
      const {key} = scope.read();
      const current = () => form.isConnected && scope.current() && scope.read().key === key;
      prepare.disabled = true;
      try {
        await prepareLocal(form, key, text => { if (current()) status.textContent = text; });
        if (current()) prepare.textContent = "模型已就绪";
      } catch (error) {
        if (!current()) return;
        status.textContent = error.message;
        prepare.textContent = "重试准备模型";
        prepare.disabled = false;
      }
    };
  }
  wireImages(form);
  const getViews = bindViews(form, () => scope.current()?.site === "球节");
  const input = form.elements.image;
  const preview = byId("image-preview");
  const dropZone = preview?.closest(".image-drop");
  const draw = byId("draw-sample");
  bindSampleReel(form);
  const recommendations = form.querySelectorAll("[data-sample]");
  const clear = byId("clear-image");
  const title = form.querySelector(".file-title");
  let catalog, currentSample, request, suggestedName = "";
  const horseName = form.elements.horse_name;
  horseName.addEventListener("input", () => { suggestedName = ""; });
  if (exams.available(priorSlot) && scope.current()?.id !== priorSlot.id) {
    form.elements.lesion_focus.value = priorSlot.lesion;
    form.elements.lesion_focus.onchange();
  }
  refreshModels();

  function showHoverPreview(button) {
    if (input.files.length > 0 || currentSample || request) return;
    const thumb = button.querySelector("img");
    if (!thumb || !thumb.complete || !thumb.naturalWidth) return;
    preview.src = thumb.currentSrc || thumb.src;
    preview.hidden = false;
    dropZone?.classList.add("is-hover-preview");
  }
  function clearHoverPreview() {
    if (!dropZone?.classList.contains("is-hover-preview")) return;
    dropZone.classList.remove("is-hover-preview");
    if (!input.files.length) {
      preview.hidden = true;
      preview.removeAttribute("src");
    }
  }
  for (const button of recommendations) {
    button.addEventListener("pointerenter", () => showHoverPreview(button));
    button.addEventListener("focus", () => showHoverPreview(button));
    button.addEventListener("pointerleave", clearHoverPreview);
    button.addEventListener("blur", clearHoverPreview);
  }
  function refreshSamples() {
    const localFiles = input.files.length > 0 && !currentSample;
    const samplesAvailable = scope.current()?.site === "球节";
    draw.disabled = Boolean(request) || localFiles || !samplesAvailable;
    byId("featured-samples").hidden = !samplesAvailable;
    draw.querySelector("span").textContent = currentSample ? "换一张样片" : "随机抽取样片";
    for (const button of recommendations) {
      const selected = currentSample && (button.dataset.sample === currentSample.filename ||
        button.querySelector("img").src === new URL(currentSample.url, document.baseURI).href);
      button.setAttribute("aria-pressed", String(Boolean(selected)));
    }
    clear.hidden = input.files.length === 0;
    if (!form.hasAttribute("aria-busy")) {
      const submit = form.querySelector('[type="submit"]');
      submit.disabled = Boolean(request) || !scope.current();
      submit.querySelector("span").textContent = currentSample ? "用此样片新建检查" : "上传影像";
    }
  }
  input.addEventListener("change", () => {
    request?.abort();
    request = null;
    if (suggestedName && horseName.value === suggestedName) horseName.value = "";
    suggestedName = "";
    currentSample = null;
    form.elements.quality_confirmed.checked = false;
    refreshSamples();
  });
  refreshSamples();
  clear.onclick = () => {
    input.value = "";
    input.dispatchEvent(new Event("change"));
    input.focus();
  };
  async function loadSample(sample) {
    if (form.hasAttribute("aria-busy") || (!sample && input.files.length && !currentSample)) return;
    clearHoverPreview();
    request?.abort();
    const selectionRequest = new AbortController();
    request = selectionRequest;
    const active = () => form.isConnected && request === selectionRequest;
    refreshSamples();
    title.textContent = "正在载入研究样片…";
    try {
      if (!sample) {
        catalog ??= await api("./api/demo-images", {signal:selectionRequest.signal});
        if (!active()) return;
        if (!catalog.length) throw new Error("暂无可用样片，请上传本地影像。");
        const pool = catalog.length > 1 ? catalog.filter(item => item.url !== currentSample?.url) : catalog;
        sample = pool[Math.floor(Math.random() * pool.length)];
      }
      const response = await fetch(sample.url, {signal:selectionRequest.signal});
      if (!response.ok) throw new Error(response.status === 401 ? "登录已过期，请重新登录。" : "样片载入失败，可重试或上传本地影像。");
      const blob = await response.blob();
      if (!active()) return;
      const selection = new DataTransfer();
      selection.items.add(new File([blob], sample.filename, {type:blob.type}));
      horse.resetSample();
      input.files = selection.files;
      input.dispatchEvent(new CustomEvent("change", {detail:{sample}}));
      currentSample = {...sample, url:response.headers.get("Content-Location") || sample.url};
      if (!horseName.value.trim()) {
        suggestedName = sample.horse_name;
        horseName.value = suggestedName;
      }
      title.textContent = "已载入 " + sample.horse_name + " · " + sample.filename + (sample.projection ? "" : " · 请选择投照方向");
      refreshSamples();
    } catch (error) {
      if (active()) title.textContent = (input.files.length ? "已保留 " + input.files[0].name + "。" : "") + formatError(error);
    } finally {
      if (active()) {
        request = null;
        refreshSamples();
      }
    }
  }
  draw.onclick = () => loadSample();
  for (const button of recommendations) button.onclick = () => {
    const {sample: filename, projection} = button.dataset;
    loadSample({filename, projection, horse_name:"研究样片 " + button.dataset.id + " 号",
      url:"./api/demo-images/" + encodeURIComponent(filename)});
  };
  action(form, "正在上传…", async active => {
    const horseName = form.elements.horse_name.value.trim();
    if (!horseName) throw new Error("请填写马匹名称或编号。");
    const [mainImage, ...additional] = Array.from(form.elements.image.files);
    const [projection, ...otherViews] = getViews();
    const {slot, key} = scope.read();
    const quality = form.elements.quality_confirmed.checked;
    const payload = imagePayload(mainImage, projection, quality, slot.id);
    payload.set("horse_name", horseName);
    for (const [key,value] of Object.entries(horse.fields())) payload.set(key,value);
    if (browserDemo) {
      const {detectorForSlot} = await import("../detectors.js");
      await detectorForSlot(slot.id, key);
      if (!active()) return;
    }
    if (key !== slot.detector) payload.set("detector", key);
    const record = await api("./api/cases", {method:"POST", body:payload});
    const message = await attachFiles(record, additional, otherViews, quality);
    if (active()) {
      if (message) uploadMessage = {id:record.id, message};
      location.hash = caseLink(record.id);
      notify(message ? "主图已保存，请核对附图。" : "影像已上传。");
    }
  });
}

function manualVisit() {
  page.innerHTML = heading("手动登记就诊", "先记录马匹和就诊备注，之后可在同一病例中补充影像。",
    '<a class="secondary" href="#new">返回影像检查</a>') + `
    <section class="card manual-card"><h2>就诊信息</h2><form id="manual-form">${visitFields()}${exams.fields()}${errorBox}
      <button type="submit" class="primary">保存登记 ${icon("arrow")}</button></form></section>`;
  const form = byId("manual-form");
  const horse = bindHorse(form,pickerOptions);
  const scope = exams.bind(form);
  form.querySelector('[type="submit"]').disabled = !scope.current();
  action(form, "正在登记…", async active => {
    const horse_name = form.elements.horse_name.value.trim();
    if (!horse_name) throw new Error("请填写马匹名称或编号。");
    const record = await api("./api/visits", json({horse_name, ...horse.fields(), comment:form.elements.comment.value.trim(), slot_id:scope.read().slot.id}));
    if (active()) {
      location.hash = caseLink(record.id);
      notify("就诊登记已保存。");
    }
  });
}
function openDialog(content, closeId) {
  dialog.innerHTML = content;
  dialog.showModal();
  byId(closeId).onclick = () => dialog.close();
}
dialog.addEventListener("cancel",event=>{
  if(dialog.querySelector('form[aria-busy="true"]')) event.preventDefault();
});
function editVisit(record, saved) {
  openDialog(`<h2 id="dialog-title">编辑就诊记录</h2><p class="dim">${escape(record.id)}</p>
    <form id="edit-form">${visitFields(record)}${errorBox}<div class="dialog-actions"><button class="secondary" type="button" id="cancel-edit">取消</button><button class="primary" type="submit">保存修改</button></div></form>`,"cancel-edit");
  const form=byId("edit-form");
  const horse = bindHorse(form,{...pickerOptions,record});
  action(form,"正在保存…",async active=>{
    const horse_name=form.elements.horse_name.value.trim(),comment=form.elements.comment.value.trim();
    if(!horse_name) throw new Error("请填写马匹名称或编号。");
    const cancel=byId("cancel-edit");cancel.disabled=true;
    try {
      const updated=await api(casePath(record.id),{...json({horse_name,comment,...horse.fields(),visit_revision:record.visit_revision}),method:"PATCH"});
      if(active()){dialog.close();saved(updated);notify("就诊信息已更新。");}
    } finally { cancel.disabled=false; }
  });
}
function deleteVisits(records, complete) {
  const single = records.length === 1;
  openDialog(`<span class="delete-symbol">${icon("trash")}</span><h2 id="dialog-title">删除 ${records.length} 条就诊记录？</h2>
    <p class="sub">${single ? escape(records[0].horse_name) + " · " + escape(records[0].id) : escape(records.slice(0,3).map(record=>record.id).join("、")) + (records.length>3?" 等":"")}<br>所选记录的影像、备注、模型结果和复核意见将一起删除。${browserDemo ? (user?.browser_guest ? "只删除本机访客演示记录。" : "删除会影响本浏览器中的所有成员。") : (user?.private_team || Object.keys(loginOptions).length) ? "删除对所有团队成员生效。" : ""}此操作不可撤销。</p>
    <form id="delete-form">${errorBox}<div class="dialog-actions"><button class="secondary" type="button" id="cancel-delete" autofocus>取消</button><button class="danger" type="submit" id="confirm-delete">确认删除 ${records.length} 条</button></div></form>`,"cancel-delete");
  const form = byId("delete-form");
  action(form,"正在删除…",async active=>{
    byId("cancel-delete").disabled = true;
    const removed = [], failed = [];
    for (const record of records) {
      try { await api(casePath(record.id),{method:"DELETE"});removed.push(record.id); }
      catch(error) { failed.push(`${record.id}（${formatError(error)}）`); }
    }
    if(active()) { dialog.close();complete(removed,failed); }
  });
}
const worklists = {
  analysis: {title:"待分析", icon:"scan", description:"影像已上传，等待逐张筛查和定位。", action:"打开分析", empty:"目前没有等待分析的影像"},
  reviews: {title:"人工复核", icon:"check", description:"逐张核对筛查、定位结果与原片，签署报告。同一病例可符合多项筛选条件。", action:"进入复核", empty:"目前没有待复核的病例"},
  filing: {title:"病例归档", icon:"folder", description:"办理归档，或查阅已经归档的病例及复核报告。", action:"办理归档", empty:"目前没有待归档的病例"}
};

function navRoute(record) {
  if (record.archived_at || record.status === "reviewed") return "filing";
  if (record.status === "uploaded") return "analysis";
  if (record.status === "analyzed") return "reviews";
  return "dashboard";
}

function selectNav(route) {
  for (const link of byId("navigation").querySelectorAll("nav a")) {
    const current = link.hash === "#" + route;
    link.classList.toggle("selected", current);
    if (current) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
}

function hydrateThumbs(rootNode, ticket) {
  const targets = [...rootNode.querySelectorAll(".horse-thumb[data-thumb-src]")];
  if (!targets.length) return;
  let cursor = 0;
  async function pump() {
    while (cursor < targets.length) {
      if (ticket !== revision || !rootNode.isConnected) return;
      const slot = targets[cursor++];
      const src = slot.dataset.thumbSrc;
      if (!src || slot.querySelector("img")) continue;
      await new Promise(resolve => {
        const img = new Image();
        img.decoding = "async";
        img.alt = "";
        img.onload = () => {
          if (ticket === revision && slot.isConnected) {
            slot.prepend(img);
            slot.classList.add("has-thumb");
          }
          resolve();
        };
        img.onerror = () => resolve();
        img.src = src;
      });
    }
  }
  const concurrency = Math.min(2, targets.length);
  for (let i = 0; i < concurrency; i++) pump();
}

function horseMedia(record) {
  const initial = escape(Array.from(record.horse_name)[0] || "马");
  const primary = record.images?.[0];
  if (primary?.url) {
    const extra = record.images.length > 1 ? `<b class="thumb-count" aria-hidden="true">${record.images.length}</b>` : "";
    return `<span class="horse-thumb" data-thumb-src="${escape(primary.url)}"><span class="horse-avatar" aria-hidden="true">${initial}</span>${extra}</span>`;
  }
  return `<span class="horse-avatar" aria-hidden="true">${initial}</span>`;
}

function worklist(route, records) {
  const ticket = revision;
  const queue = worklists[route];
  const filing = route === "filing";
  const pending = records.filter(r => !r.archived_at && (
    filing ? r.status === "reviewed" || r.status === "registered" : r.status === (route === "analysis" ? "uploaded" : "analyzed")
  ));
  const archived = filing ? records.filter(r => r.archived_at) : [];
  let showArchived = filing && !pending.length && archived.length > 0;
  const reviewing = route === "reviews";
  let resultFilter = "all";
  const counts = {all: pending.length};
  if (reviewing) {
    for (const record of pending) {
      for (const key of reviewResultKeys(record)) counts[key] = (counts[key] || 0) + 1;
    }
  }
  page.innerHTML = heading(queue.title, queue.description, newLink) + `
    <section class="card queue-card"><header class="queue-header"><div class="queue-tabs">
      ${filing ? '<button type="button" data-filed="no">待归档 <b>'+pending.length+'</b></button><button type="button" data-filed="yes">已归档 <b>'+archived.length+'</b></button>'
        : '<h2>待处理病例 <span class="count-tag">'+pending.length+'</span></h2>'}</div>
      <label class="search-field">${icon("search")}<input type="search" id="queue-search" placeholder="搜索马匹或就诊编号" aria-label="搜索当前队列"></label></header>
      ${reviewing ? `<div class="review-filters" role="group" aria-label="按逐片模型结果筛选病例">
        ${Object.entries(reviewResultLabels).map(([key,label]) => `<button type="button" data-review-filter="${key}" aria-pressed="${key === resultFilter}">${label} <b>${counts[key] || 0}</b></button>`).join("")}
      </div>` : ""}
      <div id="queue-list"></div></section>`;
  const query = byId("queue-search");
  const renderRows = () => {
    const term = query.value.trim().toLowerCase();
    const list = showArchived ? archived : pending;
    const shown = list.filter(r => (resultFilter === "all" || reviewResultKeys(r).has(resultFilter))
      && [r.id, r.horse_name].some(s => String(s).toLowerCase().includes(term)));
    const filtering = Boolean(term) || resultFilter !== "all";
    byId("queue-list").innerHTML = shown.length ? shown.map(r => {
      const openReport = route === "reviews" || (filing && r.status === "reviewed");
      const action = showArchived ? (openReport ? "查看报告" : "查看病例") : queue.action;
      const status = showArchived ? "已归档" : filing ? (r.status === "registered" ? "仅登记" : "已确认复核") : route === "reviews" && r.report?.revision ? "已有复核草稿" : statusNames[r.status];
      const time = showArchived ? r.archived_at : r.reviewed_at || r.analyzed_at || r.created_at;
      const evidence = reviewing ? Array.from(reviewResultKeys(r), key =>
        `<span class="queue-signal" data-signal="${key}">${reviewResultLabels[key]}</span>`).join(" / ") : "";
      return `<article class="queue-row">${horseMedia(r)}<div class="queue-person"><strong>${reviewing ? `<a href="${caseLink(r.id)}" title="打开病例原片">${escape(r.horse_name)}</a>` : escape(r.horse_name)}</strong><small>${escape(r.id)}</small>${evidence}</div>
        <div class="queue-meta"><span>${escape(status)}${verdictLabel(r) ? " · " + verdictLabel(r) : ""}</span><small>${r.images.length} 张影像 · ${escape(dateText(time))}</small></div>
        <a class="secondary" href="${openReport ? reportLink(r.id) : caseLink(r.id)}">${action} ${icon("arrow")}</a></article>`;
    }).join("") : `<div class="empty large-empty"><span class="tile-icon">${icon(queue.icon)}</span><h3>${filtering ? "没有匹配的病例" : showArchived ? "目前没有已归档的病例" : queue.empty}</h3>${filtering ? '<button class="secondary" id="clear-queue">清除筛选</button>' : '<a class="secondary" href="#dashboard">查看历史记录</a>'}</div>`;
    hydrateThumbs(byId("queue-list"), ticket);
    byId("clear-queue")?.addEventListener("click", () => { query.value=""; resultFilter="all"; renderRows(); query.focus(); });
    for (const tab of page.querySelectorAll("[data-review-filter]")) tab.setAttribute("aria-pressed", String(tab.dataset.reviewFilter === resultFilter));
    for (const tab of page.querySelectorAll("[data-filed]")) tab.setAttribute("aria-pressed", String((tab.dataset.filed === "yes") === showArchived));
  };
  query.oninput = renderRows;
  for (const tab of page.querySelectorAll("[data-review-filter]")) tab.onclick = () => { resultFilter = tab.dataset.reviewFilter; renderRows(); };
  for (const tab of page.querySelectorAll("[data-filed]")) tab.onclick = () => { showArchived = tab.dataset.filed === "yes"; renderRows(); };
  renderRows();
}

function archive(records) {
  const ticket = revision;
  const selected = new Set(), perPage = 8;
  const stats = [
    {title:"全部就诊", count:records.length, filter:"all"},
    {title:"已收影像", count:records.reduce((n,r)=> n+(r.images?.length||0),0), filter:null},
    {title:"待人工复核", count:records.filter(r=>r.status==="analyzed").length, filter:"analyzed"},
    {title:"归档记录", count:records.filter(r=>r.archived_at).length, filter:"archived"}
  ];
  const description = browserDemo ? (user?.browser_guest
    ? "本机演示访客的检查和归档，与成员演示记录分开。仅保存在此浏览器，不用于诊断。"
    : "本浏览器保存的检查与归档报告，同一浏览器内的四位成员可共同查看。") :
    (user?.private_team || Object.keys(loginOptions).length) ? "连接本服务的团队成员共享就诊记录、检查影像和归档报告。" : "集中管理就诊记录、检查影像和归档报告。";
  page.innerHTML = heading("历史记录",description,newLink) + `
    <dl class="ledger-counts" aria-label="工作台概览">${stats.map(({title,count,filter})=> filter
      ? `<div class="count-cell"><button type="button" class="count-filter" data-quick-filter="${filter}" aria-pressed="${dashboardState.filter === filter}"><dt>${title}</dt><dd>${count}</dd></button></div>`
      : `<div class="count-cell count-static"><dt>${title}</dt><dd>${count}</dd></div>`).join("")}</dl>
    <section class="card ledger"><header class="ledger-head"><div><h2>就诊记录 <span class="count-tag">${records.length}</span></h2></div><div class="tools">
      <label class="search-field">${icon("search")}<input type="search" id="case-search" placeholder="搜索马匹、编号或备注" aria-label="搜索就诊记录"></label>
      <select id="status-filter" aria-label="筛选记录状态">${Object.entries(stateNames).map(([key,label])=>`<option value="${key}">${label}</option>`).join("")}</select>
      <select id="verdict-filter" aria-label="复核判定"><option value="all">全部结论</option>${Object.entries(verdicts).map(([key,label])=>`<option value="${key}">${label}</option>`).join("")}</select></div></header>
    <div id="horse-filter" hidden></div>
    <div class="selection-bar"><span id="match-count"></span><div class="row-actions"><button type="button" class="text-button" id="refresh-records">刷新记录</button><button type="button" class="text-danger" id="batch-delete" disabled>${icon("trash")} 批量删除</button></div></div>
    <p id="batch-feedback" role="status" hidden></p><div id="case-list"></div><footer class="pager" id="pager"></footer></section>
    <aside class="casebook-shelf" aria-label="公开只读报告">
      <span class="shelf-title"><svg class="winter-ornament" aria-hidden="true"><use href="#winter-star"/></svg><strong>快速展示 · 预计算报告</strong></span>
      <div class="shelf-links"><a href="./static/examples.html#18">18 号 · 球节正位片 →</a><a href="./static/examples.html#75">75 号 · 球节正位片 →</a></div>
    </aside>`;
  const query=byId("case-search"),filter=byId("status-filter"),verdict=byId("verdict-filter");
  const quickFilters = [...page.querySelectorAll("[data-quick-filter]")];
  byId("refresh-records").onclick=render;
  query.value=dashboardState.query;filter.value=dashboardState.filter;verdict.value=dashboardState.verdict;
  let currentShown = [], currentMatches = 0;

  function syncSelection() {
    byId("match-count").textContent = selected.size ? `已选择 ${selected.size} 条记录` : `共 ${currentMatches} 条记录`;
    byId("batch-delete").disabled = !selected.size;
    const master = byId("select-page");
    if (master && currentShown.length) {
      master.checked = currentShown.every(r => selected.has(r.id));
      master.indeterminate = !master.checked && currentShown.some(r => selected.has(r.id));
    }
    for (const row of byId("case-list").querySelectorAll("tr[data-id]")) {
      const box = row.querySelector(".row-select");
      const on = selected.has(row.dataset.id);
      if (box) box.checked = on;
      row.classList.toggle("is-selected", on);
    }
  }

  function refresh() {
    const term=query.value.trim().toLowerCase(),key=filter.value;
    const horse = dashboardState.horseId && records.find(r => r.horse_id === dashboardState.horseId);
    const bar = byId("horse-filter");
    bar.hidden = !horse;
    if (horse) {
      bar.innerHTML = `<strong>${escape(horse.horse_name)} · ${escape(horse.horse_code)}</strong>
        <a href="${followLink(horse.id)}">＋ 为该马新建复查</a><button type="button" class="text-button">清除马匹筛选</button>`;
      bar.querySelector("button").onclick = () => { dashboardState.horseId=null;change(); };
    } else dashboardState.horseId = null;
    for (const btn of quickFilters) btn.setAttribute("aria-pressed", String(btn.dataset.quickFilter === key));
    const matches=records.filter(r=>(!horse || r.horse_id===horse.horse_id)
      && (verdict.value==="all" || (r.status==="reviewed" && r.report?.verdict===verdict.value))
      && [r.id,r.horse_code,r.horse_name,r.comment].some(v=>String(v??"").toLowerCase().includes(term))
      && (key==="all" || (key==="archived"?Boolean(r.archived_at):key==="active"?!r.archived_at:r.status===key)));
    const pages=Math.max(1,Math.ceil(matches.length/perPage));dashboardState.page=Math.max(1,Math.min(pages,dashboardState.page));
    const shown=matches.slice((dashboardState.page-1)*perPage,dashboardState.page*perPage);
    currentShown = shown;
    currentMatches = matches.length;
    byId("case-list").innerHTML=shown.length ? `<div class="table-scroll"><table><thead><tr><th class="col-check"><input type="checkbox" id="select-page" aria-label="全选本页记录"></th><th>马匹 / 就诊编号</th><th>就诊备注</th><th>影像</th><th>状态</th><th>登记时间</th><th>操作</th></tr></thead><tbody>${shown.map(record=>`<tr data-id="${escape(record.id)}" class="${selected.has(record.id)?"is-selected":""}"><td class="col-check"><input type="checkbox" class="row-select" aria-label="选择 ${escape(record.id)}" ${selected.has(record.id)?"checked":""}></td>
    <td class="col-horse"><a class="horse-cell" href="${caseLink(record.id)}">${horseMedia(record)}<span class="horse-text"><strong>${escape(record.horse_name)}</strong><small>${escape(record.id)}</small></span></a>
      ${record.horse_id ? `<button type="button" class="horse-code" title="筛选这匹马的就诊记录">${escape(record.horse_code)}</button>` : ""}</td>
    <td class="comment-cell col-comment" title="${escape(record.comment)}">${escape(record.comment||"暂无备注")}</td><td class="col-images">${record.images?.length||0} 张</td><td class="col-status">${archiveBadge(record)}<small>${escape(statusNames[record.status])}</small>${verdictLabel(record) ? `<strong class="ledger-verdict">${verdictLabel(record)}</strong>` : ""}</td><td class="col-time">${escape(dateText(record.created_at))}</td>
    <td class="col-actions"><div class="row-actions"><a href="${caseLink(record.id)}">查看</a><button type="button" class="text-button row-edit">编辑</button><button type="button" class="text-danger row-delete">删除</button></div></td></tr>`).join("")}</tbody></table></div>` : `<div class="empty large-empty"><span class="tile-icon">${icon("book")}</span><h3>${records.length?"没有匹配的就诊记录":"从第一条就诊记录开始"}</h3><p>${records.length?"请更换搜索词或筛选条件。":"登记马匹和就诊备注即可保存，稍后也能补充影像。"}</p>${records.length?'<button class="secondary" id="reset-search">清除筛选</button>':'<a class="secondary" href="#new">新建第一条记录</a>'}</div>`;
    byId("pager").innerHTML=`<span>每页 ${perPage} 条 · 第 ${dashboardState.page} / ${pages} 页</span><div><button class="secondary" id="prev-page" ${dashboardState.page<=1?"disabled":""}>上一页</button><button class="secondary" id="next-page" ${dashboardState.page>=pages?"disabled":""}>下一页</button></div>`;
    if (shown.length) {
      const master=byId("select-page");
      master.onchange=()=>{shown.forEach(r=>master.checked?selected.add(r.id):selected.delete(r.id));syncSelection();};
    }
    for(const row of byId("case-list").querySelectorAll("tr[data-id]")) {
      const rec=shown.find(r=>r.id===row.dataset.id);
      const code = row.querySelector(".horse-code");
      if (code) code.onclick = () => { dashboardState.horseId=rec.horse_id;change(); };
      row.querySelector(".row-select").onchange=event=>{event.target.checked?selected.add(rec.id):selected.delete(rec.id);syncSelection();};
      row.querySelector(".row-edit").onclick=()=>editVisit(rec,updated=>archive(records.map(r=>r.id===updated.id?updated:r)));
      row.querySelector(".row-delete").onclick=()=>remove([rec]);
    }
    syncSelection();
    hydrateThumbs(byId("case-list"), ticket);
    byId("prev-page").onclick=()=>{dashboardState.page--;refresh();};byId("next-page").onclick=()=>{dashboardState.page++;refresh();};
    if(byId("reset-search"))byId("reset-search").onclick=()=>{query.value="";filter.value=verdict.value="all";dashboardState.horseId=null;change();};
  }
  function change() { selected.clear();dashboardState.query=query.value;dashboardState.filter=filter.value;dashboardState.verdict=verdict.value;dashboardState.page=1;refresh(); }
  for (const btn of quickFilters) btn.onclick = () => { filter.value = btn.dataset.quickFilter; change(); };
  function remove(items) {
    deleteVisits(items,(removed,failed)=>{
      archive(records.filter(r=>!removed.includes(r.id)));
      const feedback=byId("batch-feedback");
      feedback.textContent=`已删除 ${removed.length} 条记录。`+(failed.length?`删除失败：${failed.join("、")}。可以重新选择后重试。`:"");
      feedback.className=failed.length?"error":"success";feedback.hidden=false;
    });
  }
  query.oninput=change;filter.onchange=verdict.onchange=change;byId("batch-delete").onclick=()=>remove(records.filter(r=>selected.has(r.id)));
  refresh();
}

const archiveButton = '<button id="archive-visit" class="primary" type="button">' + icon("folder") + ' 归档病例</button>';
const reportLink = id => "#report/" + encodeURIComponent(id);

function archiveAction(record, refresh) {
  byId("archive-visit")?.addEventListener("click", async event => {
    const button = event.currentTarget;
    const ticket = revision;
    button.disabled = true;
    try {
      const updated = await api(casePath(record.id) + "/archive", {method:"POST"});
      if (ticket === revision) { refresh(updated); notify("病例已归档。"); }
    } catch (error) { if (ticket === revision) notify(formatError(error)); }
    finally { button.disabled = false; }
  });
}

function enableAttachment(form, record, onSaved) {
  wireImages(form);
  const getViews = bindViews(form, () => exams.find(record)?.site === "球节");
  action(form, "正在上传…", async active => {
    const message = await attachFiles(record, Array.from(form.elements.image.files), getViews(), form.elements.quality_confirmed.checked);
    const updated = await api(casePath(record.id) + "?include_signed_evidence=true");
    if (active()) {
      if (message) uploadMessage = {id:record.id, message};
      if (dialog.open) dialog.close();
      onSaved(updated);
      if (!message) notify("影像已保存。");
    }
  });
}

function earlyDraftLabel(record) {
  return record.report?.revision ? "继续人工草稿" : "先写人工草稿";
}

function earlyDraftButton(record) {
  return `<button type="button" id="open-early-draft" class="secondary">${icon("book")} ${earlyDraftLabel(record)}</button>`;
}

function openEarlyDraft(record) {
  const report = record.report || {};
  let version = report.revision || 0;
  openDialog(`<h2 id="dialog-title">人工报告草稿</h2><p class="dim">${escape(record.id)} · ${escape(record.horse_name)}</p>
    <p>当前仅记录人工阅片所见。未取得 AI 结果不代表阴性，须完成分析并核对证据后才能签署。</p>
    <form id="early-draft-form">${reportFields(report.findings, report.conclusion)}
      <p class="dim" role="status">${escape(draftStatus(report))}</p>${errorBox}
      <div class="dialog-actions"><button type="button" class="secondary" id="close-early-draft">返回阅片</button>
      <button type="submit" class="primary">保存草稿</button></div></form>`, "close-early-draft");
  const form = byId("early-draft-form");
  const close = byId("close-early-draft");
  action(form,"正在保存…",async active => {
    close.disabled = true;
    try {
      const updated = await api(casePath(record.id) + "/report", {...json({...reportText(form),revision:version}),method:"PUT"});
      if (!active() || !form.isConnected) return;
      version = updated.report.revision;
      record.report = updated.report;
      form.querySelector('[role="status"]').textContent = draftStatus(updated.report, "草稿已保存");
      const entry = byId("open-early-draft");
      if (entry) entry.innerHTML = icon("book") + " " + earlyDraftLabel(record);
    } catch (error) {
      if (error.status === 409) throw new Error(formatError(error) + " 本次文字仍在输入框中，请先复制，再返回阅片并刷新核对最新草稿。");
      throw error;
    } finally { close.disabled = false; }
  });
}

function analysisSummary(record, analyzed, signed, slot) {
  const count = record.images.length;
  if (!analyzed && !exams.available(slot)) {
    return `<section class="case-result-strip analysis-failed" id="analysis-summary"><p role="alert">暂时没有与本病例匹配的模型，请核对检查项目或刷新页面。</p>${earlyDraftButton(record)}</section>`;
  }
  const primaryBoxes = filmAnalysis(record, record.images[0])?.detections?.length;
  const completed = analyzed && record.images.filter(image => filmAnalysis(record, image)).length;
  const primaryAction = primaryBoxes ? (count > 1 ? "查看主图候选框" : "查看候选框") : "核对主图";
  const action = analyzed
    ? `<nav class="reading-actions" aria-label="阅片操作">${signed ? "" : `<button type="button" id="go-to-primary" class="primary">${primaryAction}</button>`}
       <a href="${reportLink(record.id)}" id="open-report" class="${signed ? "primary" : "secondary"}">${icon("book")} ${signed ? "查看复核报告" : record.report?.revision ? "继续复核报告" : "编写复核报告"}</a></nav>`
    : `<form id="analyze-form">${exams.detectorField(slot, record.pending_detector, {saved:true})}<button class="primary" type="submit">${icon("scan")} 开始分析</button>${errorBox}</form>${earlyDraftButton(record)}`;
  return `<section class="case-result-strip ${analyzed ? "" : "awaiting-analysis"}" id="analysis-summary" aria-label="阅片提示">
    <div><div class="result-meta"><b>${analyzed ? "阅片提示" : escape(slot.site + " · " + slot.lesion)}</b>
      <span id="analysis-state" role="status">${analyzed ? `分析完成 ${completed}/${count} 张 · ${escape(dateText(record.analyzed_at))}` : "待分析"}</span></div>
    ${analyzed ? resultStrip(record, escapeHTML) + '<div id="current-result" aria-live="polite"></div>'
      : `<h2 id="analysis-title">${count} 张影像已上传，等待分析</h2><p id="analysis-lead">${browserDemo ? "点击「开始分析」后，模型将在本机逐张实时推理。首次运行需下载模型或导入离线包。" : "将逐张筛查并定位候选区域，分析完成后可切换影像查看各自结果。"}</p>
        ${browserDemo ? `<div class="analysis-tools">${modelTools()}</div>` : ""}`}</div>${action}</section>`;
}

// History belongs to the live visit. Keep it outside the signed document and
// fetch only the previous visit if a better matching projection is needed.
function bindHorseHistory(record) {
  const toggle = byId("horse-history-toggle"), panel = byId("horse-history");
  if (!toggle || !panel) return;
  const visits = record.horse_history;
  const recent = visits.find(v => v.slot_id === caseSlotId(record) && v.status === "reviewed");
  const projection = record.images[0]?.projection;
  toggle.onclick = async () => {
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded",String(!panel.hidden));
    if (panel.hidden || panel.childElementCount) return;
    panel.innerHTML = visits.map(v => {
      const signed = v.status === "reviewed";
      const result = signed ? verdicts[v.verdict] || "已签署 · 未记录判定" : statusNames[v.status];
      return `<article ${v === recent ? 'class="recent-signed"' : ""}>
        ${v.primary_image_url ? `<img loading="lazy" alt="${escape(v.primary_projection)}" src="${escape(v.primary_image_url)}">` : ""}
        <div>${v === recent ? "<small>同项目最近签署</small>" : ""}<strong>${escape(result)}</strong>
        <small>${escape(dateText(v.created_at))} · ${escape(v.id)}</small><span>${escape(v.primary_projection || "无影像")}</span></div>
        <nav>${signed ? `<a href="${reportLink(v.id)}" target="_blank" rel="noopener">原报告 ↗</a>` : ""}
        <a href="${caseLink(v.id)}" target="_blank" rel="noopener">原病例 ↗</a></nav></article>`;
    }).join("");
    if (!recent || !projection || projection === "未确认" || projection === recent.primary_projection) return;
    try {
      const full = await api(casePath(recent.id) + "?include_signed_evidence=true");
      if (!panel.isConnected || full.horse_id !== record.horse_id) return;
      const matching = (full.signed_evidence || full).images.find(image => image.projection === projection);
      const item = panel.querySelector(".recent-signed");
      if (matching && item.querySelector("img")) {
        const thumb = item.querySelector("img");
        thumb.src = matching.url;
        thumb.alt = projection;
        item.querySelector("span").textContent = projection + " · 同投照";
      }
    } catch { /* Keep the primary thumbnail when the other visit is unavailable. */ }
  };
}

const historyToggle = record => record.horse_history?.length
  ? `<button type="button" id="horse-history-toggle" aria-expanded="false" aria-controls="horse-history">同马历史 ${record.horse_history.length}</button>` : "";

function detail(record) {
  const slot = exams.find(record);
  unmountViewer?.();
  unmountViewer = undefined;
  const base = casePath(record.id);
  const analyzed = ["analyzed", "reviewed"].includes(record.status);
  const signed = record.status === "reviewed";
  const creator = user?.browser_guest ? user.display_name : (Object.hasOwn(loginOptions, record.created_by) ? loginOptions[record.created_by] : record.created_by);
  const hasImage = record.has_image;
  const stage = signed ? (record.archived_at ? 6 : 5) : analyzed ? 2 : 1;
  selectNav(navRoute(record));
  const notice = uploadMessage?.id === record.id ? uploadMessage.message : "";
  if (notice) uploadMessage = null;
  page.innerHTML = `<div class="clinical-page-head"><div class="case-line"><a class="back-link" href="#dashboard">‹ 历史记录</a>
    <div class="case-heading"><h1 class="display-title">${escape(record.horse_name)}</h1><code>${escape(record.id)}</code>${statusBadge(record.status)}
      <div class="case-follow">${historyToggle(record)}<a href="${followLink(record.id)}">＋ 新建复查</a></div></div></div>${hasImage ? progressBar(stage) : ""}</div>
    <section id="horse-history" aria-label="同马历史" hidden></section>
    ${notice ? `<p class="error" role="alert">${escape(notice)}</p>` : ""}
    ${record.archived_at && !signed && hasImage ? '<p class="legacy-note">历史病例已归档，人工复核尚待完成。</p>' : ""}
    ${signed && record.signed_evidence && record.images.length > record.signed_evidence.images.length ?
      '<p class="legacy-note">签署后补充的影像仅供对照，未纳入已签署报告。</p>' : ""}
    ${hasImage ? analysisSummary(record, analyzed, signed, slot) + '<div id="viewer-host"></div>' + (record.archived_at ? '<div id="archive-images"></div>' : '') : ""}
    <section class="card visit-summary"><div class="spread"><div class="panel-title"><h2>就诊信息</h2>${archiveBadge(record)}</div>
      <div class="row-actions"><button id="edit-visit" class="secondary">编辑记录</button>${!hasImage && !record.archived_at ? archiveButton : ""}</div></div>
      <p class="visit-comment">${escape(record.comment || "暂无就诊备注")}</p><div class="detail-meta"><span>${icon("user")} 登记人：${escape(creator)}</span><span>${escape(dateText(record.created_at))}</span>${record.archived_at ? `<span>归档于 ${escape(dateText(record.archived_at))}</span>` : ""}</div>
      ${!hasImage ? '<button class="secondary" id="add-images">上传首张影像</button>' : ""}</section>`;
  const add = () => {
    if (byId("analyze-form")?.hasAttribute("aria-busy")) return;
    openDialog(`<h2 id="dialog-title">补充就诊影像</h2><p class="dim">${escape(record.id)} · ${escape(record.horse_name)}</p>
      <form id="attach-form">${imageFields(analyzed)}${errorBox}<div class="dialog-actions"><button type="button" class="secondary" id="cancel-attach">取消</button><button type="submit" class="primary">保存影像</button></div></form>`, "cancel-attach");
    enableAttachment(byId("attach-form"),record,refreshDetail);
  };
  const refreshDetail = updated => updated.archived_at ? render() : detail(updated);
  bindHorseHistory(record);
  mountArchiveImages(byId("archive-images"),record,escapeHTML,openDialog);
  byId("edit-visit").onclick = () => editVisit(record,refreshDetail);
  byId("add-images")?.addEventListener("click",add);
  archiveAction(record,refreshDetail);
  const form = byId("analyze-form");
  if (form) exams.watchDetector(form);
  const summary = byId("analysis-summary");
  if (form) bindModelTools(form, summary);
  byId("open-early-draft")?.addEventListener("click", () => openEarlyDraft(record));
  if (hasImage) unmountViewer = mountViewer(byId("viewer-host"), record, {
    api, site:slot?.site, onUpload:add, reviewButton:byId("go-to-primary"),
    resultsHost:byId("film-results"), onSelect:analyzed ? bindSummary(summary, record, escapeHTML) : null,
    onReport:analyzed ? () => { location.hash = reportLink(record.id); } : form && (() => form.requestSubmit())
  });
  if (form) action(form,"模型分析中…",async active => {
    const {key} = exams.selection(form, slot);
    const explicit = key !== slot.detector || (record.pending_detector && record.pending_detector !== key);
    const suffix = explicit ? "/" + encodeURIComponent(key) : "";
    const progress = ({detail}) => {
      if (active() && detail.caseId === record.id) byId("analysis-title").textContent = `正在分析第 ${detail.index} / ${detail.total} 张影像…`;
    };
    summary.classList.remove("analysis-failed");
    byId("analysis-state").textContent = "分析中";
    byId("analysis-title").textContent = `正在分析 ${record.images.length} 张影像…`;
    const lead = byId("analysis-lead");
    lead.textContent = browserDemo ? "正在核对影像和模型版本…" : "正在进行整片筛查和病灶定位。";
    let updated;
    window.addEventListener("equivision-analysis-progress", progress);
    const controls = [form.elements.detector, summary.querySelector("[data-import]"), byId("viewer-upload"), byId("viewer-report"), byId("edit-visit")].filter(Boolean);
    for (const control of controls) control.disabled = true;
    try {
      if (browserDemo) {
        byId("analysis-state").textContent = "准备模型";
        byId("analysis-title").textContent = "正在准备本机模型…";
        lead.textContent = downloadSize(key);
        await prepareLocal(form, key, text => { if (active()) lead.textContent = text; });
        if (!active()) return;
        byId("analysis-state").textContent = "实时推理";
        byId("analysis-title").textContent = "正在逐张筛查和定位…";
        lead.textContent = "请保持页面打开。";
      }
      updated = await api(base + "/analyze" + suffix, {method:"POST"});
    } catch (error) {
      if (!active()) return;
      // A concurrent analysis or a lost response can leave a completed result on the server.
      updated = await api(base).catch(() => null);
      if (!active()) return;
      if (!updated || !["analyzed","reviewed"].includes(updated.status)) {
        summary.classList.add("analysis-failed");
        byId("analysis-state").textContent = "可重试";
        byId("analysis-title").textContent = "暂未取得分析结果";
        byId("analysis-lead").textContent = "已上传的影像保留在病例中，可再次点击「开始分析」。";
        throw error;
      }
    } finally {
      window.removeEventListener("equivision-analysis-progress", progress);
      for (const control of controls) control.disabled = false;
    }
    if (active()) {
      detail(updated);
      if (!dialog.open) window.scrollTo(0,0);
      notify("分析完成，请核对原片与模型结果。");
    }
  });
}

function verdictField(selected) {
  return `<fieldset class="verdict-field"><legend>目标判定 <span class="optional">选填 · 本次检查</span></legend>
    <div>${Object.entries(verdicts).map(([key,label]) =>
      `<label><input type="radio" name="verdict" value="${key}" ${selected === key ? "checked" : ""}><span>${label}</span></label>`).join("")}
      <button type="button" class="text-button" id="clear-verdict">清除</button></div></fieldset>`;
}

function reportFields(findings = "", conclusion = "") {
  return `<label>影像所见（选填）<textarea name="findings" rows="4" maxlength="4000" placeholder="记录不同投照位观察到的影像特征、位置与测量情况">${escape(findings)}</textarea></label>
    <label>复核结论（选填）<textarea name="conclusion" rows="3" maxlength="2000" placeholder="记录人工判断及需要进一步核查的内容">${escape(conclusion)}</textarea></label>`;
}

function reportText(form) {
  const {findings, conclusion} = form.elements;
  return {findings:findings.value.trim(),conclusion:conclusion.value.trim()};
}

function draftStatus(report, label = "最近保存") {
  return report.updated_at ? `${label} · ${report.author} · ${dateText(report.updated_at)}` : "草稿可保存，下次打开时继续编辑。";
}

function reportPage(record) {
  selectNav(navRoute(record));
  if (!["analyzed","reviewed"].includes(record.status)) {
    location.replace(caseLink(record.id));
    return;
  }
  const signed = record.status === "reviewed";
  const live = record;
  if (signed && record.signed_evidence) {
    record = {...record, ...record.signed_evidence, archived_at:record.archived_at};
  }
  const slot = exams.find(record);
  const report = record.report || {};
  const images = record.images || [];
  const priorFindings = report.findings || "";
  const priorConclusion = report.conclusion || (signed ? record.review_note : "") || "";
  const formBody = signed ? `<section class="signed-section">${verdictLabel(record) ? `<h3>目标判定</h3><p class="signed-verdict">${verdictLabel(record)}</p>` : ""}${record.empty_review_confirmed
    ? '<p>复核人已确认留空提交，未填写目标判定、影像所见或复核结论。</p>'
    : `<h3>影像所见</h3><p>${escape(priorFindings || "未填写")}</p><h3>复核结论</h3><p>${escape(priorConclusion || "未填写")}</p>`}
    <div class="report-signature">${icon("check")} ${escape(record.reviewer)} 已确认 <time>${escape(dateText(record.reviewed_at))}</time></div>
    ${record.signed_evidence ? "" : '<p class="dim">历史报告依据当前留存的病例资料整理。</p>'}
    <a href="${casePath(record.id)}/report/download" class="secondary" id="download-report" download>下载签署报告（HTML）</a></section>` : `<form id="report-form">
    ${verdictField(report.verdict)}${reportFields(priorFindings, priorConclusion)}
    <p class="dim" id="draft-status" role="status">${escape(draftStatus(report))}</p>
    ${errorBox}<div class="report-buttons"><button class="secondary" type="submit" id="save-report-draft">保存草稿</button><button class="primary" id="confirm-report" type="submit">${icon("check")} 确认复核</button></div></form>`;
  page.innerHTML = `<header class="clinical-page-head"><div><a class="back-link" href="${caseLink(record.id)}">‹ 返回阅片</a><div class="case-heading">
    <h1 class="display-title">人工复核报告</h1><code>${escape(record.id)}</code></div></div><div class="report-head-actions">${signed ? (record.archived_at ? '<a href="#dashboard" class="secondary">查找历史记录</a>' : archiveButton) : ""}</div></header>
    ${progressBar(signed ? (record.archived_at ? 6 : 5) : 3)}
    <div class="report-layout"><article class="card structured-report"><div class="report-topline"><span class="report-masthead"><span class="report-emblem">${icon("mark")}</span><span lang="en">EQUIVISION</span><em>· 运动马影像科</em></span>${record.archived_at ? archiveBadge(record) : signed ? statusBadge("reviewed") : '<span class="badge analyzed">待人工确认</span>'}</div>
      <h2 class="display-title">${escape(record.horse_name)} <span>· ${escape(slot?.site)}影像检查</span></h2>
      <div class="report-facts"><span>检查日期 <b>${escape(dateText(record.created_at))}</b></span><span>检查影像 <b>${images.length} 张</b></span>
        ${signed && report.author && report.author !== record.reviewer ? `<span>草稿作者 <b>${escape(report.author)}</b></span>` : ""}
        <span>复核人 <b>${escape(signed ? record.reviewer : user.display_name)}</b></span></div>
      ${record.comment ? `<p class="visit-context"><strong>就诊备注</strong>　${escape(record.comment)}</p>` : ""}
      ${formBody}${record.archived_at ? `<p class="dim">归档时间 · ${escape(dateText(record.archived_at))}</p>` : ""}</article>
    <aside class="report-aside">${live.horse_history?.length ? `<section class="report-history">${historyToggle(live)}<div id="horse-history" hidden></div></section>` : ""}
      <section class="card"><div class="panel-title"><h2>影像、标注与测量</h2><a href="${caseLink(record.id)}">返回阅片</a></div>
      ${images.map((im,i)=>`<div class="report-evidence"><img src="${escape(im.url)}" alt=""><div><b>${i===0?"主图":"附图 "+i} · ${escape(im.projection)}</b><small>${escape(im.filename)}</small><small>${signalText(filmAnalysis(record, im))}</small><small>影像质量 · ${escape(im.quality || "未确认")}</small>
      ${(im.measurements || []).map(m=>`<span>${m.kind==="distance"?"距离":"角度"}　${Number(m.value).toFixed(1)} ${m.kind==="distance"?"px":"°"}</span>`).join("")}
      ${(im.annotations || []).map(a=>`<span>人工标注 · ${escape(a.label)}（${escape(a.updated_by)}）${a.ai_assist ? " · AI 辅助起稿 · 候选 " + String(a.ai_assist.candidate_index).padStart(2,"0") : ""}</span>`).join("")}</div></div>`).join("")}</section>
      ${reportResults(record, escapeHTML)}</aside></div>${signed ? '<div id="archive-images"></div>' : ''}`;
  bindHorseHistory(live);
  mountArchiveImages(byId("archive-images"),record,escapeHTML,openDialog);
  archiveAction(record,render);
  const form = byId("report-form");
  if (!form) return;
  byId("clear-verdict").onclick = () => {
    for (const input of form.elements.verdict) input.checked = false;
  };
  let version = report.revision || 0;
  const save = async (confirm) => {
    const {findings,conclusion} = reportText(form);
    const body = {findings,conclusion,verdict:form.elements.verdict.value || null,revision:version};
    if (confirm) {
      body.annotation_revision = record.annotation_revision || 0;
      body.review_context = record.review_context;
    }
    if (!findings && !conclusion && !body.verdict) {
      if (!confirm) throw new Error("请先填写一项草稿内容。");
      openDialog(`<h2 id="dialog-title">留空提交复核？</h2><p class="sub">目标判定、影像所见和复核结论均为空。继续将以${escape(user.display_name)}的姓名签署此报告，并记录留空确认。</p>
        <div class="dialog-actions"><button class="secondary" type="button" id="cancel-empty-review" autofocus>返回填写</button><button class="primary" type="button" id="sign-empty-review">确认留空提交</button></div>`, "cancel-empty-review");
      const confirmed = await new Promise(resolve => {
        let accepted = false;
        byId("sign-empty-review").onclick = () => { accepted = true; dialog.close(); };
        dialog.addEventListener("close", () => resolve(accepted), {once:true});
      });
      if (!confirmed || !form.isConnected) return;
      body.empty_review_confirmed = true;
    }
    const updated = await api(casePath(record.id)+(confirm?"/review":"/report"),{...json(body),method:confirm?"POST":"PUT"});
    if (!form.isConnected) return;
    if (confirm) { await render(); window.scrollTo(0,0); notify("复核人及签署时间已记录。"); }
    else { version=updated.report.revision; byId("draft-status").textContent=draftStatus(updated.report, "草稿已保存"); }
  };
  form.addEventListener("submit",async event => {
    event.preventDefault();
    if (form.getAttribute("aria-busy")==="true") return;
    const confirm = event.submitter?.id !== "save-report-draft";
    const error = form.querySelector(".error");
    const controls=[byId("save-report-draft"),byId("confirm-report")];
    error.hidden=true; form.setAttribute("aria-busy","true");
    controls.forEach(button => button.disabled=true);
    try { await save(confirm); }
    catch (err) {
      error.textContent=formatError(err);
      error.hidden=false;
      if (err.status === 409) {
        const refresh = document.createElement("button");
        refresh.type = "button";
        refresh.className = "secondary";
        refresh.id = "refresh-report";
        refresh.textContent = "核对最新报告";
        refresh.addEventListener("click", async () => {
          refresh.disabled = true;
          try {
            const latest = await api(casePath(record.id) + "?include_signed_evidence=true");
            if (!form.isConnected) return;
            // Keep unsubmitted text while refreshing the image evidence.
            const fields = ["findings", "conclusion", "verdict"];
            const pending = fields.map(key => form.elements[key].value);
            reportPage(latest);
            const updatedForm = byId("report-form");
            if (updatedForm && latest.report.revision === version) {
              fields.forEach((key, i) => {
                if (key === "verdict" && !pending[i]) byId("clear-verdict").click();
                else updatedForm.elements[key].value = pending[i];
              });
            } else if (updatedForm) {
              const previous = document.createElement("details");
              const summary = document.createElement("summary");
              summary.textContent = "查看本次未提交的文字与判定";
              previous.append(summary);
              for (const [i, label] of ["影像所见", "复核结论", "目标判定"].entries()) {
                const text = document.createElement("p");
                text.textContent = label + " · " + ((i === 2 ? verdicts[pending[i]] : pending[i]) || "未填写");
                previous.append(text);
              }
              updatedForm.prepend(previous);
            }
          } catch (reloadError) { notify(formatError(reloadError)); refresh.disabled=false; }
        });
        error.append(" ", refresh);
      }
    }
    finally { form.removeAttribute("aria-busy"); controls.forEach(button => button.disabled=false); }
  });
}

async function render() {
  const ticket = ++revision;
  clearPreview();
  unmountViewer?.();
  unmountViewer = undefined;
  if(dialog.open) dialog.close();
  document.body.dataset.auth = user ? "in" : "out";
  document.body.classList.toggle("reading", !!user && /^#(?:case|report)\//.test(location.hash));
  document.body.classList.toggle("case-reading", !!user && /^#case\//.test(location.hash));
  byId("navigation").hidden = byId("identity").hidden = !user;
  byId("display-name").textContent = user?.display_name || "";
  byId("nav-evaluation").hidden = !user?.admin;
  const research = document.querySelector(".top .research");
  if (research && browserDemo) research.lastChild.textContent = user?.browser_guest
    ? " 本机演示访客 · 不用于诊断" : " 浏览器演示 · 病例保存在本机";
  if (research && !browserDemo) research.innerHTML = "<i></i> " + (user?.private_team
    ? "团队共享 · 病例保存在服务器" : "研究原型");
  page.setAttribute("aria-busy","false");
  if (!user) { login(); return; }
  if (!location.hash) history.replaceState(null, "", "#new");
  const route = location.hash.slice(1);
  const followUp = route.startsWith("new?") && new URLSearchParams(route.slice(4)).get("followup");
  const isReport = route.startsWith("report/");
  const isCase = route.startsWith("case/") || isReport;
  const historyPage = route === "dashboard" || route === "archive";
  const queue = Object.hasOwn(worklists, route);
  byId("crumb").textContent = historyPage ? "历史记录" : queue ? worklists[route].title : isReport ? "复核报告" : isCase ? "阅片工作台" : route === "manual" ? "手动登记" : "新建检查";
  selectNav(historyPage ? "dashboard" : queue ? route : isCase ? "" : "new");
  if (route === "manual") { manualVisit(); return; }
  if (!historyPage && !isCase && !queue && !followUp) { createVisit(); return; }
  page.innerHTML = '<p class="sub">正在读取病例…</p>';
  page.setAttribute("aria-busy","true");
  try {
    const result = await api(followUp ? casePath(followUp) : historyPage || queue ? "./api/cases"
      : casePath(decodeURIComponent(route.slice(route.indexOf("/")+1))) + "?include_signed_evidence=true");
    if (ticket !== revision) return;
    if (followUp) createVisit(result);
    else if (historyPage) archive(result);
    else if (queue) worklist(route, result);
    else if (isReport) reportPage(result);
    else detail(result);
  } catch (error) {
    if (ticket === revision) {
      page.innerHTML = `<div class="card"><h2>暂时无法读取</h2><p class="error" role="alert">${escapeHTML(formatError(error))}</p><button class="secondary" id="retry" type="button">重试</button> <a href="#archive">返回病例档案</a></div>`;
      byId("retry").onclick = render;
    }
  } finally {
    if (ticket === revision) page.setAttribute("aria-busy","false");
  }
}

window.addEventListener("hashchange",() => { render(); window.scrollTo(0,0); });
byId("logout").addEventListener("click",async () => {
  const button = byId("logout");
  button.disabled = true;
  try {
    await api("./api/logout",{method:"POST"});
    user = null;
    history.replaceState(null,"",location.pathname);
    render();
    notify("已退出工作台。");
  } catch (error) { notify(formatError(error)); }
  finally { button.disabled = false; }
});

try { loginOptions = await api("./api/login-options"); }
catch { loginOptions = {}; }
try { user = await api("./api/me"); }
catch (error) { if (error instanceof TypeError) notify(formatError(error)); }
render();
