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
    ${slots.some(s => s.id === "carpus-osteophyte" && !available(s)) ?
      `<details class="slot-note"><summary>腕关节新骨增生为何暂不可用？</summary>
      <p>已确认 5 张新骨生成、63 张无病变，另 1 张标为其他病变。阳性片较少，尚无独立验证结果，腕关节模型暂未上线。请勿用球节模型分析腕片。</p></details>` : ""}`;
  }

  function detectorField(slot, preferred) {
    if (!available(slot)) return "";
    const choices = variants(slot);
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
    function updateDetectors() {
      if (target) target.innerHTML = detectorField(current(), preferred);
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
    if (target) target.onchange = () => onChange?.(false);
    return {current, read:() => selection(form, current())};
  }

  return {available, find, fields, detectorField, watchDetector, selection, bind};
}
