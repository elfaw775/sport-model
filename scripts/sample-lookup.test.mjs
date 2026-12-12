import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {readFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import test from "node:test";

const read = name => readFile(new URL("../" + name, import.meta.url));
const hash = data => createHash("sha256").update(data).digest("hex");
const originals = await Promise.all(["23-LF-正位.jpg", "16-侧位.jpg"].map(name =>
  read("training/data/sporthorse_v2/images/test/" + name)));
const screening = JSON.parse(await read("backend/models/dinov2-fetlock-84.json"));
const slot = "fetlock-fracture";
const files = {};
const detectors = [];
for (const key of ["v2","v3"]) {
  const bytes = files[key] = await read("backend/pages/sample-results-" + key + ".json");
  const data = JSON.parse(bytes);
  detectors.push({key, model_id:data.model, sha256:data.sha256, threshold:data.threshold,
    slot_id:slot, experimental:key === "v3", sample_sha256:hash(bytes), sample_sizes:originals.map(b => b.length)});
}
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
const {analyzeSamples} = await import("../backend/pages/sample-lookup.js");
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
    id:i ? "1" : "primary", blob:new Blob([raw]), filename:"private.jpg",
    width:i ? 220 : 1317, height:i ? 449 : 1401
  }))};
});
test.after(() => { delete globalThis.indexedDB; delete globalThis.self; });

function post(action, run = () => assert.fail("Unexpected live model invocation")) {
  const path = "/api/cases/EV-000001/" + action;
  return handleCases(new Request(new URL(path.slice(1), scope), {method:"POST"}), path, {}, run);
}

test("matches the exact 23 and 16 films in one atomic request without weights or private parameters", async t => {
  let key = "v2";
  const network = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url.href, new URL("../backend/pages/sample-results-" + key + ".json", import.meta.url).href);
    assert.deepEqual(Object.keys(options), ["signal"]);
    assert.ok(options.signal instanceof AbortSignal);
    return new Response(files[key]);
  });
  for (key of ["v2", "v3"]) {
    const original = structuredClone(record);
    const response = await post(key === "v2" ? "analyze-samples" : "analyze-samples/v3");
    assert.equal(response.status, 200);
    const saved = await response.json();
    assert.equal(saved.status, "analyzed");
    for (const [i,image] of saved.images.entries()) {
      const analysis = image.analysis;
      assert.equal(analysis.detector, key);
      assert.equal(analysis.source, "sample-precomputed");
      assert.equal(analysis.image_sha256, hash(originals[i]));
      assert.equal(analysis.screening.predicted_positive, true);
      assert.equal(analysis.detections.length, i ? (key === "v2" ? 2 : 3) : 0);
    }
    await assert.rejects(post("analyze-samples"), {status:409});
    record = original;
  }
  assert.equal(network.mock.callCount(), 2);
  assert.equal(writes, 2);
});

test("one changed image returns 204, leaves all pending and never downloads weights", async t => {
  const network = t.mock.method(globalThis, "fetch", async () => new Response(files.v2));
  const changed = Buffer.from(originals[1]);
  changed[500] ^= 1;
  for (const bytes of [Buffer.from("unrelated"), changed]) {
    record.images[1].blob = new Blob([bytes]);
    assert.equal((await post("analyze-samples/v2")).status, 204);
  }
  assert.equal(network.mock.callCount(), 1);
  assert.equal(writes, 0);
  assert.equal(record.status, "uploaded");
  await assert.rejects(post("analyze-samples/unsupported"), {status:422});
});

test("transport failure and corrupted bytes prompt manual inference without committing or blocking retries", async t => {
  const error = {status:503, message:/本机实测/};
  t.mock.method(globalThis, "fetch", async () => { throw new DOMException("Timed out","TimeoutError"); })
    .mock.mockImplementationOnce(async () => new Response(files.v3));
  await assert.rejects(post("analyze-samples"), error);
  await assert.rejects(post("analyze-samples"), error);
  assert.equal(writes, 0);
  const rows = JSON.parse(files.v2).images;
  const live = await post("analyze", (_blob, key, {index}) => {
    const {screening,detections} = rows[hash(originals[index - 1])];
    return {model:detectors[0].model_id, sha256:detectors[0].sha256, threshold:.2,
      screening, detections, source:"sample-precomputed", image_sha256:"spoof"};
  });
  assert.equal(live.status, 200);
  assert.equal(writes, 1);
  assert.equal(record.images[0].analysis.source, undefined);
  assert.equal(record.images[0].analysis.image_sha256, undefined);
});

test("even a correctly pinned file must match model, screening, dimensions and score limits", async t => {
  let body;
  t.mock.method(globalThis, "fetch", async () => new Response(body));
  for (const corrupt of [
    data => data.key = "v3",
    data => data.sha256 = detectors[1].sha256,
    data => data.screening_sha256 = "wrong",
    data => data.threshold = .5,
    (_,row) => row.width++,
    (_,row) => row.screening.threshold = .9,
    (_,row) => row.detections[0].score = .1
  ]) {
    const data = JSON.parse(files.v2);
    corrupt(data, data.images[hash(originals[1])]);
    body = JSON.stringify(data);
    await assert.rejects(analyzeSamples(record, {...detectors[0], sample_sha256:hash(body)}), {status:503});
  }
});
