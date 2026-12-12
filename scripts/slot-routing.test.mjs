import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {registerHooks} from "node:module";
import test from "node:test";

test("only an active slot with a packaged detector can resolve a model", async t => {
  const body = JSON.stringify({
    default: "v2",
    detectors: [{key: "v2"}, {key: "v3"}],
    slots: [
      {id: "fetlock-fracture", status: "active", detector: "v2"},
      {id: "experiment", status: "active", detector: "v3"},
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
  assert.equal((await detectorForSlot("experiment")).key, "v3");
  for (const id of ["carpus-osteophyte", "disabled", "unknown", "", undefined, "unconfigured", "unpackaged"]) {
    await t.test(`reject ${JSON.stringify(id)} instead of using v2`, async () => {
      await assert.rejects(detectorForSlot(id), /未启用/);
    });
  }
});
