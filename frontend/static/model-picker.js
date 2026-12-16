// The registry defines available examinations. Only offer model variants
// belonging to that examination and bundled with the current deployment.
export const caseSlotId = record => record.slot_id === undefined ? "fetlock-fracture" : record.slot_id;

export function modelPicker(slots, catalog, escape) {
  const variants = slot => catalog?.detectors.filter(d => d.slot_id === slot.id) || [];
  const available = slot => slot?.status === "active" && Boolean(slot.detector)
    && (!catalog || ((!catalog.screening || catalog.screening.file === slot.screening)
      && variants(slot).some(d => d.key === slot.detector && !d.experimental)));
  const find = record => slots.find(slot => slot.id === caseSlotId(record));
  const sites = [...new Set(slots.map(s => s.site))];
  const options = (value, label, enabled) =>
    `<option value="${escape(value)}"${enabled ? "" : " disabled"}>${escape(label)}${enabled ? "" : "（暂不可用）"}</option>`;

  function evaluation() {
    const fetlock = slots.find(s => s.id === "fetlock-fracture");
    const wrist = slots.some(s => s.id === "carpus-osteophyte" && !available(s));
    if (!fetlock && !wrist) return "";
    return `<details class="slot-note model-eval">
      <summary>模型评测与适用范围 <span data-current-detector aria-live="polite" hidden></span></summary>
      <div class="eval-body">
        ${fetlock ? `<section>
          <h3>球节骨折定位 <small>YOLO11s</small></h3>
          <p>同一组历史测试片共 12 张、12 个标注框。按分数 ≥ 0.20、框重叠度 IoU ≥ 0.50 统计，V2 与 V3 的三项计数相同。</p>
          <div class="eval-counts"><b>命中 3 框</b><b>误报 2 框</b><b>漏检 9 框</b></div>
          <p>12 月 12 日的 V3 数据集共 153 张，训练 128 张、验证 13 张、测试 12 张。新增 69 张全部用于训练。工作台仍提供原有 84 张样片。</p>
        </section>
        <section>
          <h3>球节整片筛查 <small>DINOv2</small></h3>
          <p>84 张片做五折交叉验证。按折外预测统计，阳性检出 <b>66/68</b>，阴性判对 <b>16/16</b>。仅用图像高度也能判对 81/84，需留意采集偏差。部署时用全部 84 张重拟合分类头。</p>
          <p>新增 69 张骨折片中，筛查提示 67 张。V2 只定位到 76 处病灶中的 7 处。没有候选框仍需复核。</p>
        </section>` : ""}
        ${wrist ? `<section>
          <h3>腕关节新骨生成 <small>未启用</small></h3>
          <p>共 69 张，5 张新骨生成、63 张无病变、1 张其他病变。排除其他病变后，对 68 张做探索性筛查。重复五折 500 次，DINOv2 平均折内 AUC 为 <b>0.619</b>，仅用投照方向为 <b>0.623</b>。尚无独立验证，请勿用球节模型分析腕片。</p>
        </section>` : ""}
        <p class="eval-limit">小样本评测仅供参考，请以人工复核为准。</p>
      </div>
    </details>`;
  }

  function fields() {
    const choices = sites.map(site => {
      const group = slots.filter(s => s.site === site);
      const enabled = group.some(available);
      return options(site, !enabled && group.length === 1 ? site + " · " + group[0].lesion : site, enabled);
    }).join("");
    return `<dl class="model-scope">
      <dt><label for="anatomical-site">检查部位</label></dt>
      <dd><select required id="anatomical-site" name="anatomical_site">${choices}</select></dd>
      <dt><label for="lesion-focus">关注病变</label></dt>
      <dd><select required id="lesion-focus" name="lesion_focus"></select></dd>
    </dl>${slots.some(available) ? "" : '<p class="slot-warning" role="alert">暂时没有可用的检查项目，请刷新页面后重试。</p>'}
    ${evaluation()}`;
  }

  function detectorField(slot, preferred, {saved = false} = {}) {
    if (!available(slot)) return "";
    const choices = variants(slot);
    // A pending study can outlive the experimental model that was requested.
    if (saved && preferred && !choices.some(d => d.key === preferred)) {
      return `<label class="detector-field">原定位模型未启用，请重选
        <select required id="detector-key" name="detector">
          <option disabled selected value="">请选择定位模型</option>
          ${choices.map(d => options(d.key, d.label || d.key, true)).join("")}
        </select></label>`;
    }
    if (choices.length < 2) return "";
    const key = choices.some(d => d.key === preferred) ? preferred : slot.detector;
    return `<label class="detector-field">定位模型<select id="detector-key" name="detector">
      ${choices.map(d => `<option value="${escape(d.key)}"${d.key === key ? " selected" : ""}>${escape(d.label || d.key)}</option>`).join("")}
    </select>${choices.filter(d => d.experimental && d.note).map(d =>
      `<small data-variant="${escape(d.key)}"${d.key === key ? "" : " hidden"}>${escape(d.note)}</small>`).join("")}</label>`;
  }

  function watchDetector(form) {
    form.addEventListener("change", event => {
      if (event.target.name !== "detector") return;
      for (const note of form.querySelectorAll("[data-variant]")) {
        note.hidden = note.dataset.variant !== event.target.value;
      }
    });
  }

  function selection(form, slot) {
    if (!available(slot)) throw new Error("此检查暂未启用，请核对部位与病变。");
    const key = form.elements.detector?.value ?? slot.detector;
    if (key !== slot.detector && !variants(slot).some(d => d.key === key)) {
      throw new Error("所选模型与检查项目不匹配。");
    }
    return {slot, key};
  }

  function bind(form, preferred, onChange) {
    const site = form.elements.anatomical_site;
    const lesion = form.elements.lesion_focus;
    const target = form.querySelector("[data-detectors]");
    const current = () => slots.find(s => s.site === site.value && s.lesion === lesion.value && available(s));
    function updateVersion() {
      const label = form.querySelector("[data-current-detector]");
      if (!label) return;
      const slot = current();
      label.hidden = slot?.id !== "fetlock-fracture";
      if (label.hidden) return;
      const key = form.elements.detector?.value ?? slot.detector;
      const version = key.toUpperCase();
      label.textContent = !catalog ? "服务端仅 " + version
        : variants(slot).length === 1 ? "仅 " + version
        : version + (key === slot.detector ? " · 默认" : " · 实验");
    }
    function updateDetectors() {
      if (target) target.innerHTML = detectorField(current(), preferred);
      updateVersion();
      preferred = undefined;
    }
    function updateLesions() {
      lesion.innerHTML = slots.filter(s => s.site === site.value)
        .map(s => options(s.lesion, s.lesion, available(s))).join("");
      updateDetectors();
    }
    watchDetector(form);
    updateLesions();
    site.onchange = () => { updateLesions(); onChange?.(true); };
    lesion.onchange = () => { updateDetectors(); onChange?.(false); };
    if (target) target.onchange = () => { updateVersion(); onChange?.(false); };
    return {current, read:() => selection(form, current())};
  }

  return {available, find, fields, detectorField, watchDetector, selection, bind};
}
