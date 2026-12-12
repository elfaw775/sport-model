// Recognize explicit view tokens only. Words like 外侧髁 describe the lesion.
export function namedProjection(filename) {
  const stem = filename.normalize("NFKC").replace(/\s*\+\s*/g,"+").replace(/\.[a-z0-9]+$/i, "").toUpperCase();
  if (/(?:非|不是|疑似|不确定|排除|未确认)\s*(?:正位|侧位|斜位|DP|LM|ML)/.test(stem)) return "冲突";
  const tokens = stem.match(/正位|侧位|斜位|[正侧斜](?=\s*\+)|(?<=\+)[正侧斜]|(?<![A-Z])(?:DMP(?:A|L)?LO|DLP(?:A|L)?MO|DPL|DPA|DP|LM|ML)(?![A-Z])/g) || [];
  const views = new Set(tokens.map(t => /^(?:正|DP$|DPL$|DPA$)/.test(t) ? "正位" :
    /^(?:侧|LM$|ML$)/.test(t) ? "侧位" : "斜位"));
  if (views.size === 1) return [...views][0];
  const separator = /[正侧斜]位?\+[正侧斜]|(?:DPA?|DPL|LM|ML)\+(?:DPA?|DPL|LM|ML)/;
  if (views.size === 2 && views.has("正位") && separator.test(stem)) {
    return views.has("侧位") ? "正位+侧位" : "正位+斜位";
  }
  return views.size ? "冲突" : "";
}

export function reconcileView(named, predicted) {
  if (named === "冲突") return ["", "文件名中的方向不明确，请核对"];
  if (named.includes("+") || named === "斜位") return [named, "按文件名填写，模型不判断组合片或斜位"];
  if (predicted === "正位" || predicted === "侧位") {
    if (named && named !== predicted) return ["", "文件名为" + named + "，模型建议" + predicted + "，请核对"];
    return [predicted, named ? "文件名与模型建议一致" : "由球节影像模型建议，可修改"];
  }
  return named ? [named, "按文件名填写，模型未确认"] : ["", "方向不确定，请手动选择"];
}

export function bindViews(form, allowModel = () => true) {
  const list = form.querySelector(".view-list");
  const template = list.querySelector(".view-row").cloneNode(true);
  let version = 0;
  form.elements.image.addEventListener("change", event => {
    const generation = ++version;
    const files = Array.from(event.target.files);
    const sample = event.detail?.sample;
    const quality = form.elements.quality_confirmed;
    quality.checked = false;
    const rows = (files.length ? files : [null]).map((file, index) => {
      const row = template.cloneNode(true);
      const field = row.querySelector("select");
      const info = row.querySelector("small");
      if (index) field.name = "projection_" + index;
      if (files.length > 1) {
        const prefix = form.id === "visit-form" && index === 0 ? "主图" : "影像 " + (index+1);
        row.querySelector(".view-name").textContent = prefix + " · " + file.name;
      }
      field.addEventListener("change", () => {
        row.dataset.manual = "true";
        info.textContent = field.value ? "已手动选择" : "请选择投照方向";
      });
      if (sample) {
        field.value = sample.projection || "";
        info.textContent = field.value ? "来自样片目录，可修改" : "请核对样片方向";
      } else if (file) {
        info.textContent = "正在本机判断方向…";
      }
      return row;
    });
    list.replaceChildren(...rows);
    if (sample) return;
    // Decode sequentially to avoid holding a batch of full-resolution bitmaps.
    const current = () => version === generation && form.isConnected;
    async function suggest() {
      for (const [index, file] of files.entries()) {
        if (!current()) return;
        const row = rows[index];
        const named = namedProjection(file.name);
        let predicted = "", reason = "";
        if (allowModel() && !row.dataset.manual && (!named || named === "正位" || named === "侧位") &&
            file.size <= 10 * 1024 * 1024) {
          try {
            const {suggestProjection} = await import("./projection.js");
            if (!current()) return;
            ({projection:predicted, reason} = await suggestProjection(file));
          } catch { /* A missing model must never block manual entry. */ }
        }
        if (!current()) return;
        if (row.dataset.manual) continue;
        const [value, note] = reconcileView(named, predicted);
        row.querySelector("select").value = value;
        row.querySelector("small").textContent = !named && !value && reason ? reason : note;
      }
    }
    void suggest();
  });
  return () => Array.from(list.querySelectorAll("select"), field => field.value);
}
