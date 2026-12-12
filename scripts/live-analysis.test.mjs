import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import test from "node:test";

const read = name => readFile(new URL("../" + name, import.meta.url));
const hash = data => createHash("sha256").update(data).digest("hex");
const examples = JSON.parse(await read("backend/static/example-reports.json"));
const originals = await Promise.all(examples.map(row =>
  read("training/data/sporthorse_v2/images/" + (row.id === "18" ? "val/" : "test/") + row.filename)));
assert.deepEqual(originals.map(hash), examples.map(row => row.image_sha256));
const screening = JSON.parse(await read("backend/models/dinov2-fetlock-84.json"));
const slot = "fetlock-fracture";
const detectors = ["v2","v3"].map((key,i) => ({
  key, model_id:"live@" + key, sha256:String(i + 1).repeat(64), threshold:.2,
  slot_id:slot, experimental:key === "v3"
}));
const catalog = JSON.stringify({default:"v2", detectors, screening, screening_sha256:screening.sha256,
  slots:[{id:slot, detector:"v2", status:"active", screening:screening.file}]});

const scope = "https://example.org/sport-model/";
globalThis.self = {registration:{scope}};
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "./model-pins.js") return {shortCircuit:true, url:`data:text/javascript,export const catalogHash="${hash(catalog)}"`};
    if (name === "./vendor/fflate.js") return next("fflate", context);
    if (name === "./static/polygon.js") return next("../static/polygon.js", context);
    return next(name, context);
  }
});
const {handleCases} = await import("../backend/pages/cases.js");
const {readingGuide} = await import("../backend/static/reading-guide.js");
const {exportReview} = await import("../backend/pages/review.js");
const {getCatalog} = await import("../backend/pages/detectors.js");
hooks.deregister();

// Only expose the single read/write record operations used by these two endpoints.
let record, writes;
function request(result) {
  const req = {result};
  queueMicrotask(() => req.onsuccess());
  return req;
}
globalThis.indexedDB = {open:() => request({transaction:() => {
  const tx = {objectStore:() => ({
    get:() => request(structuredClone(record)),
    put:value => { writes++; record = structuredClone(value); return request(1); }
  })};
  setImmediate(() => tx.oncomplete());
  return tx;
}})};

test.before(async () => {
  const mock = test.mock.method(globalThis, "fetch", async () => new Response(catalog));
  try { await getCatalog(); } finally { mock.mock.restore(); }
});
test.beforeEach(() => {
  writes = 0;
  record = {number:1, status:"uploaded", evidence_revision:2, slot_id:slot, images:originals.map((raw,i) => ({
    id:i ? "1" : "primary", blob:new Blob([raw]), filename:i ? "renamed.jpg" : examples[i].public_filename,
    width:examples[i].width, height:examples[i].height, annotations:[], measurements:[]
  }))};
});
test.after(() => { delete globalThis.indexedDB; delete globalThis.self; });

function post(action, run = () => assert.fail("Unexpected live model invocation")) {
  const path = "/api/cases/EV-000001/" + action;
  return handleCases(new Request(new URL(path.slice(1), scope), {method:"POST"}), path, {}, run);
}

function prediction(key, index) {
  const spec = detectors.find(item => item.key === key);
  // Distinct from the real example reports, so any hidden lookup fails this assertion.
  return {model:spec.model_id, sha256:spec.sha256, threshold:spec.threshold,
    screening:{model:screening.model_id, score:index / 100, threshold:screening.threshold, predicted_positive:false},
    detections:[], source:"sample-precomputed", image_sha256:"spoof"};
}

test("both exact demonstration files run live once per film, even after renaming or selecting V3", async t => {
  const network = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected lookup"));
  for (const key of ["v2","v3"]) {
    const original = structuredClone(record);
    const calls = [];
    const response = await post(key === "v2" ? "analyze" : "analyze/v3", async (blob, selected, {index}) => {
      calls.push([index,selected,hash(new Uint8Array(await blob.arrayBuffer()))]);
      return prediction(selected, index);
    });
    assert.deepEqual(calls, examples.map((row,i) => [i+1,key,row.image_sha256]));
    assert.equal(response.status, 200);
    const saved = await response.json();
    assert.equal(saved.status, "analyzed");
    for (const [i,image] of saved.images.entries()) {
      const analysis = image.analysis;
      assert.equal(analysis.detector, key);
      assert.deepEqual(analysis.screening, prediction(key, i+1).screening);
      assert.equal(analysis.source, "browser-live");
      assert.match(readingGuide(analysis,String), /本机实时推理/);
      assert.equal(analysis.image_sha256, undefined);
    }
    await assert.rejects(post("analyze"), {status:409});
    record = original;
  }
  assert.equal(network.mock.callCount(), 0);
  assert.equal(writes, 2);
});

test("a stale page gets a 204 miss for the retired lookup with no reads from the network or writes", async t => {
  const network = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected lookup"));
  for (const suffix of ["", "/v2", "/v3"]) {
    const response = await post("analyze-samples" + suffix);
    assert.equal(response.status, 204);
    assert.equal(response.body, null);
  }
  assert.equal(network.mock.callCount(), 0);
  assert.equal(writes, 0);
  assert.equal(record.status, "uploaded");
});

test("live failure never substitutes an example report, and a retry reruns the whole batch", async t => {
  const network = t.mock.method(globalThis, "fetch", () => assert.fail("Unexpected lookup"));
  await assert.rejects(post("analyze", (_blob,key,{index}) => {
    if (index === 2) throw new Error("worker failed");
    return prediction(key,index);
  }), {status:503, message:/worker failed/});
  assert.equal(writes, 0);
  assert.equal(record.status, "uploaded");
  const seen = [];
  await post("analyze", (_blob,key,{index}) => {
    seen.push(index);
    return prediction(key,index);
  });
  assert.deepEqual(seen,[1,2]);
  assert.equal(writes, 1);
  assert.equal(network.mock.callCount(), 0);
});

test("previously signed precomputed results retain their provenance in the viewer and exported report", async () => {
  const image = record.images[0];
  image.analysis = {...prediction("v2",1), image_sha256:examples[0].image_sha256};
  record.status = "reviewed";
  record.report = {findings:"", conclusion:""};
  record.images = [image];
  record.signed_evidence = structuredClone(record);
  assert.match(readingGuide(image.analysis,String), /样片预计算结果/);
  const html = await (await exportReview(record,["report","download"])).text();
  assert.match(html,/样片预计算结果/);
  assert.ok(html.includes(examples[0].image_sha256));
  assert.match(html,/结果载入时间/);
  assert.equal(writes, 0);
});
