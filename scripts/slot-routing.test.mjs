import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";
import {catalogPins} from "./catalog-fixture.mjs";

async function offlineRegistry(t, body, pin) {
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === "./model-pins.js") return catalogPins(body, pin);
      return next(name, context);
    }
  });
  t.after(() => hooks.deregister());
  const network = t.mock.method(globalThis, "fetch", url => assert.fail("Unexpected request " + url));
  t.after(() => assert.equal(network.mock.callCount(), 0));
  // Start with an empty registry cache for each simulated worker.
  return import("../backend/pages/detectors.js?test=" + encodeURIComponent(t.name));
}

test("a mismatched embedded catalog hash fails closed without an HTTP fallback", async t => {
  const {getCatalog} = await offlineRegistry(t, '{"default":"v2"}', "0".repeat(64));
  await assert.rejects(getCatalog(), /清单校验失败/);
});

test("only an active slot with a packaged detector can resolve a model", async t => {
  const body = JSON.stringify({
    default: "v2", screening: {file:"screen.onnx", model_id:"筛查#1 · 100%"},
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
  const {detectorForSlot} = await offlineRegistry(t, body);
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
