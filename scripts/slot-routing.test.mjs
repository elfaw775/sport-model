import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {registerHooks} from "node:module";
import test from "node:test";

test("only an active slot with a packaged detector can resolve a model", async t => {
  const body = JSON.stringify({
    default: "v2", screening: {file:"screen.onnx"},
    detectors: [{key: "v2", slot_id:"fetlock-fracture"}, {key:"v3", slot_id:"fetlock-fracture", experimental:true},
      {key:"other-model", slot_id:"experiment"}, {key:"other-screen", slot_id:"mismatched-screen"}],
    slots: [
      {id: "fetlock-fracture", status: "active", detector: "v2", screening:"screen.onnx"},
      {id: "experiment", status: "active", detector: "other-model", screening:"screen.onnx"},
      {id: "mismatched-screen", status: "active", detector: "other-screen", screening:"other.onnx"},
      {id: "mismatched", status: "active", detector: "v2"},
      {id: "carpus-osteophyte", status: "planned", detector: null},
      {id: "disabled", status: "disabled", detector: "v2"},
      {id: "unconfigured", status: "active", detector: null},
      {id: "unpackaged", status: "active", detector: "missing"},
    ],
  });
  // The Pages build normally supplies the pin and serves the catalog over HTTP.
  const hash = createHash("sha256").update(body).digest("hex");
  const hook = registerHooks({
    resolve(name, context, next) {
      if (name !== "./model-pins.js") return next(name, context);
      return {shortCircuit: true, url: `data:text/javascript,export const catalogHash="${hash}"`};
    }
  });
  t.after(() => hook.deregister());
  t.mock.method(globalThis, "fetch", async url => {
    assert.ok(url.pathname.endsWith("/models/detectors.json"));
    return new Response(body);
  });
  const {detectorForSlot} = await import("../backend/pages/detectors.js");
  assert.equal((await detectorForSlot("fetlock-fracture")).key, "v2");
  assert.equal((await detectorForSlot("experiment")).key, "other-model");
  assert.equal((await detectorForSlot("fetlock-fracture","v3")).key, "v3");
  await assert.rejects(detectorForSlot("mismatched"), /定位模型不匹配/);
  await assert.rejects(detectorForSlot("mismatched-screen"), /筛查模型不匹配/);
  await assert.rejects(detectorForSlot("experiment", "v3"), /不匹配/);
  await assert.rejects(detectorForSlot("fetlock-fracture", ""), /未启用/);
  await assert.rejects(detectorForSlot("carpus-osteophyte", "v2"), /未启用/);
  for (const id of ["carpus-osteophyte", "disabled", "unknown", "", undefined, "unconfigured", "unpackaged"]) {
    await t.test(`reject ${JSON.stringify(id)} instead of using v2`, async () => {
      await assert.rejects(detectorForSlot(id), /未启用/);
    });
  }
});
