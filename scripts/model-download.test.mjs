import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {registerHooks} from "node:module";
import test from "node:test";

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "./model-pins.js") return {shortCircuit:true,url:"data:text/javascript,export const catalogHash=''"};
    return next(name, context);
  }
});
const {loadModelBytes} = await import("../backend/pages/model-download.js");
const {importModelPack} = await import("../backend/pages/model-pack.js");
hooks.deregister();

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const model = new Uint8Array([17, 6, 42, 224, 1, 0, 3, 21]);
const digest = hash(model);
const name = digest + ".bin";
const partial = name + "?partial=1";

function setup(t, respond, bytes = model, pin = hash(bytes)) {
  const requests = [], messages = [], files = new Map();
  const key = url => String(url).split("/").pop();
  const cache = {
    async put(url, response) { files.set(key(url), new Uint8Array(await response.arrayBuffer())); },
    async match(url) { return files.has(key(url)) ? new Response(files.get(key(url))) : undefined; },
    async delete(url) { return files.delete(key(url)); }
  };
  const old = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", {
    configurable:true, value:{async open(id) {
      assert.equal(id, "equivision-model-parts-v1");
      return cache;
    }}
  });
  t.after(() => old ? Object.defineProperty(globalThis, "caches", old) : delete globalThis.caches);
  const parts = [];
  for (let pos = 0; pos < bytes.length; pos += 4194304) {
    const part = bytes.subarray(pos, pos + 4194304);
    parts.push({bytes:part.length, sha256:hash(part)});
  }
  const manifest = {file:"model.onnx", sha256:pin, bytes:bytes.length, parts};
  const realTimer = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, ms) => realTimer(fn, ms === 15000 ? 15000 : 0));
  t.mock.method(globalThis, "fetch", async (url, options) => {
    if (key(url) === pin + ".json") return Response.json(manifest);
    requests.push({file:key(url), range:options.headers.Range});
    return respond(requests.length, options, key(url));
  });
  return {files, requests, messages, manifest, load:pack => loadModelBytes("model.onnx", pin, message => messages.push(message), pack)};
}

function remaining(start) {
  return new Response(model.slice(start), {status:206, headers:{"Content-Range":"bytes " + start + "-7/8"}});
}

test("interrupted transfer resumes from the last byte, preserving old verified cache entries", async t => {
  const run = setup(t, attempt => attempt === 1 ? new Response(model.slice(0,3)) : remaining(3));
  assert.deepEqual(await run.load(), model);
  assert.deepEqual(run.requests, [{file:name, range:undefined}, {file:name, range:"bytes=3-"}]);
  assert.ok(run.messages.some(message => message.includes("续传")));
  assert.equal(run.files.has(partial), false);
  assert.deepEqual(run.files.get(name), model);
  assert.deepEqual(await run.load(), model);
  assert.equal(run.requests.length, 2);
});

test("a failed model request checkpoints each prefix and the next load resumes", async t => {
  const run = setup(t, attempt => {
    if (attempt === 1) return new Response(model.slice(0,4));
    if (attempt <= 3) return new Response(null, {status:503});
    return remaining(4);
  });
  await assert.rejects(run.load(), /HTTP 503/);
  assert.deepEqual(run.files.get(partial), model.slice(0,4));
  assert.equal(run.files.has(name), false);
  assert.deepEqual(await run.load(), model);
  assert.equal(run.requests[3].range, "bytes=4-");
  assert.equal(run.files.has(partial), false);
});

test("range-ignoring servers return a usable full file", async t => {
  const run = setup(t, () => new Response(model));
  run.files.set(partial, model.slice(0,2));
  assert.deepEqual(await run.load(), model);
  assert.deepEqual(run.requests, [{file:name, range:"bytes=2-"}]);
  assert.equal(run.files.has(partial), false);
});

test("invalid ranges, stale prefixes and 416 never poison a verified part", async t => {
  for (const bad of [remaining(1), remaining(2), new Response(null, {status:416})]) {
    const run = setup(t, attempt => attempt === 1 ? bad : new Response(model));
    run.files.set(partial, new Uint8Array([0, 0]));
    assert.deepEqual(await run.load(), model);
    assert.deepEqual(run.requests.map(r => r.range), ["bytes=2-", undefined]);
    assert.equal(run.files.has(partial), false);
    assert.deepEqual(run.files.get(name), model);
  }
});

test("wrong bytes, even from cache, are never accepted and retries are bounded", async t => {
  const wrong = new Uint8Array(8);
  const run = setup(t, () => new Response(wrong));
  run.files.set(name, wrong);
  await assert.rejects(run.load(), /分片校验失败/);
  assert.equal(run.files.size, 0);
  assert.equal(run.requests.length, 3);
  assert.equal(run.messages.some(message => message.includes("100%")), false);
});

test("a cached 4 MiB part can be combined with a resumed final chunk", async t => {
  const bytes = new Uint8Array(4194304 + model.length);
  bytes.set(model, 4194304);
  const run = setup(t, () => remaining(3), bytes);
  const first = bytes.slice(0, 4194304);
  run.files.set(hash(first) + ".bin", first);
  run.files.set(partial, model.slice(0,3));
  assert.deepEqual(await run.load(), bytes);
  assert.deepEqual(run.requests, [{file:name, range:"bytes=3-"}]);
  assert.ok(run.messages.some(message => message.includes("100%")));
});

test("a mismatched complete model pin is rejected even after all part digests match", async t => {
  const run = setup(t, () => new Response(model), model, "1".repeat(64));
  await assert.rejects(run.load(), /完整模型 SHA-256/);
});

test("stalled streams time out after 15 seconds without losing received data", async t => {
  const run = setup(t, (attempt, {signal}) => {
    if (attempt > 1) return remaining(5);
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(model.slice(0, 5));
        signal.addEventListener("abort", () => controller.error(signal.reason));
      }
    }));
  });
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, ms) => timer(fn, ms === 15000 ? 1 : ms));
  assert.deepEqual(await run.load(), model);
  assert.deepEqual(run.requests.map(r => r.range), [undefined, "bytes=5-"]);
});

test("slow links checkpoint while a response is still streaming and report network speed", async t => {
  const payload = new Uint8Array(131072);
  const key = hash(payload) + ".bin?partial=1";
  let now = 0;
  t.mock.method(Date, "now", () => now);
  let stream;
  const run = setup(t, () => new Response(new ReadableStream({
    start(controller) {
      stream = controller;
      now += 11000;
      controller.enqueue(payload.subarray(0, 65536));
    }
  })), payload);
  const pending = run.load();
  await new Promise(resolve => setImmediate(resolve));
  const checkpoint = run.files.get(key);
  stream.enqueue(payload.subarray(65536));
  stream.close();
  assert.deepEqual(await pending, payload);
  assert.deepEqual(checkpoint, payload.subarray(0, 65536));
  assert.equal(run.files.has(key), false);
  assert.ok(run.messages.some(stage => /KiB\/s（网络较慢）/.test(stage)));
});

test("blocked browser storage still permits an in-memory retry", async t => {
  const run = setup(t, attempt => attempt === 1 ? new Response(model.slice(0,3)) : remaining(3));
  Object.defineProperty(globalThis, "caches", {configurable:true, get() {throw new Error("unavailable");}});
  assert.deepEqual(await run.load(), model);
  assert.deepEqual(run.requests.map(r => r.range), [undefined, "bytes=3-"]);
});

test("an imported pack needs no extra manifest requests and malformed part lists fail closed", async t => {
  const run = setup(t, () => { throw new Error("offline"); });
  run.files.set(name, model);
  assert.deepEqual(await run.load({files:[run.manifest]}), model);
  await assert.rejects(run.load({files:[{...run.manifest, parts:[]}]}), /分片清单无效/);
  await assert.rejects(run.load({files:[]}), /分片清单无效/);
  assert.equal(globalThis.fetch.mock.calls.length, 0);
});

test("portable pack checks each slice before writing and works with binary downloads blocked", async t => {
  const run = setup(t, () => { throw new Error("No network"); });
  const pack = {name:"test.zip", bytes:model.length + 4, files:[{...run.manifest,offset:2}]};
  await assert.rejects(importModelPack(new Blob([model]), pack), /完整/);
  await assert.rejects(importModelPack(new Blob([new Uint8Array(pack.bytes)]), pack), /内容/);
  assert.equal(run.files.size,0);
  run.files.set(partial,model.slice(0,2));
  await importModelPack(new Blob(["aa",model,"bb"]), pack);
  assert.equal(run.files.has(partial),false);
  assert.deepEqual(await run.load(pack),model);
  assert.equal(run.requests.length,0);
  assert.equal(fetch.mock.callCount(),0);
});
