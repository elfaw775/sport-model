import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import test from "node:test";

const reports = {};
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
for (const key of ["v2", "v3"]) {
  reports[key] = await readFile(new URL(`../backend/static/example-reports${key === "v3" ? "-v3" : ""}.json`, import.meta.url));
}
const slot = "fetlock-fracture";
const screen = JSON.parse(reports.v2)[0].screening;

// Exercise the real registry, the public report files, and rendering without downloading weights.
test("public examples are pinned to the selected detector and never write a case", async t => {
  const catalog = JSON.stringify({
    default:"v2", screening:{model_id:screen.model, threshold:screen.threshold, file:"screen.onnx"},
    slots:[{id:slot, detector:"v2", status:"active", screening:"screen.onnx"}],
    detectors:["v2","v3"].map(key => ({
      key, slot_id:slot, experimental:key === "v3", report_sha256:digest(reports[key]),
      model_id:JSON.parse(reports[key])[0].model, threshold:.2, bytes:10
    })), runtime_bytes:1, screening_bytes:1
  });
  const hook = registerHooks({
    resolve(name, context, next) {
      if (name === "../detectors.js") return {shortCircuit:true, url:new URL("../backend/pages/detectors.js", import.meta.url).href};
      if (name === "./model-pins.js") return {shortCircuit:true, url:`data:text/javascript,export const catalogHash="${digest(catalog)}"`};
      return next(name, context);
    }
  });
  t.after(() => hook.deregister());

  let requested, swap = false;
  const book = {querySelector:() => ({}), querySelectorAll:() => []};
  const home = {};
  globalThis.document = {documentElement:{dataset:{storage:"browser"}},
    querySelector:s => s === "#example-book" ? book : home};
  globalThis.location = {hash:"#18"};
  globalThis.window = {addEventListener(){}};
  t.after(() => {delete globalThis.document; delete globalThis.location; delete globalThis.window;});
  t.mock.method(globalThis, "fetch", async url => {
    if (url.pathname.endsWith("/models/detectors.json")) return new Response(catalog);
    requested = url.pathname.split("/").pop();
    if (requested === "example-reports.json") return new Response(reports.v2);
    if (requested === "example-reports-v3.json") return new Response(reports[swap ? "v2" : "v3"]);
    throw new Error("Unexpected request " + url);
  });
  let number = 0;
  async function visit(search) {
    location.search = search;
    requested = null;
    await import(`../backend/static/examples.js?test=${++number}`);
    return book.innerHTML;
  }

  location.hash = "";
  const quick = await visit("");
  assert.match(quick, /快速展示/);
  assert.match(quick, /18 号和 75 号的预计算报告/);
  assert.deepEqual([...quick.matchAll(/class="example-card" href="#(\d+)"/g)].map(m=>m[1]), ["18","75"]);
  location.hash = "#18";
  const v2 = await visit("");
  assert.match(v2, /只读预计算报告/);
  assert.equal(requested, "example-reports.json");
  assert.match(v2, /YOLO11s-fetlock-640@/);
  assert.match(v2, /examples\.html\?detector=v3#18/);
  assert.match(v2, /AI 候选框（1）/);
  const v3 = await visit("?detector=v3");
  assert.equal(requested, "example-reports-v3.json");
  assert.match(v3, /YOLO11s-fetlock-v3-exp-640@/);
  assert.match(v3, /V3 仅供研究/);
  assert.match(v3, /AI 候选框（2）/);
  assert.match(v3, /examples\.html#18/);
  assert.match(v3, /\?detector=v3#new/);
  assert.equal(home.href, "../?detector=v3#new");
  location.hash = "#75";
  assert.match(await visit("?detector=v3"), /AI 候选框（0）/);
  swap = true;
  assert.match(await visit("?detector=v3"), /示例报告校验失败/);
  for (const search of ["?detector=unknown", "?detector=v3&detector=v2"]) {
    assert.match(await visit(search), /未提供/);
    assert.equal(requested, null);
  }
  document.documentElement.dataset.storage = "";
  assert.match(await visit("?detector=v3"), /未提供/);
  assert.equal(requested, null);
  assert.doesNotMatch(await visit(""), /实验版 V3|实测推理|暂时无法载入/);
});
