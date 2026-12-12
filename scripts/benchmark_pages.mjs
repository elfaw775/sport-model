// Run after a Pages build with V3 enabled. Pulls ~141 MB of public assets, no local cases.
// No browser Cache Storage, session creation, inference or rendering in these timings.
import {readFile} from "node:fs/promises";
import {loadModelBytes} from "../work/pages-build/sport-model/model-download.js";
import {sha256} from "../work/pages-build/sport-model/detectors.js";

const site = new URL("https://elfaw775.github.io/sport-model/");
const local = new URL("../work/pages-build/sport-model/", import.meta.url);
const catalog = JSON.parse(await readFile(new URL("models/detectors.json", local)));
const spec = catalog.detectors.find(d => d.key === "v2");
const get = globalThis.fetch;
async function measure(file, load) {
  const start = performance.now();
  const bytes = await load();
  return {file, bytes:bytes.byteLength, ms:Math.round(performance.now() - start)};
}

async function asset(path, digest) {
  return measure(path, async () => {
    const res = await get(new URL(path, site), {signal:AbortSignal.timeout(30000)});
    if (!res.ok) throw new Error(path + " HTTP " + res.status);
    const buf = await res.arrayBuffer();
    if (await sha256(buf) !== digest) throw new Error(path + " differs from local build");
    return buf;
  });
}

const film = "samples/XR-027.jpg";
const sample = await asset(film, await sha256(await readFile(new URL(film, local))));
const examples = await asset("static/example-reports.json", spec.report_sha256);
const assets = [];
// The built downloader resolves content-addressed part URLs relative to its own file.
const chunks = new URL("models/chunks/", local);
globalThis.fetch = (url, options) => {
  if (!url.href.startsWith(chunks.href)) throw new Error("Unexpected asset URL");
  return get(new URL("models/chunks/" + url.href.slice(chunks.href.length), site), options);
};
try {
  for (const digest of [catalog.screening_sha256, catalog.wasm_sha256, spec.sha256]) {
    const {file} = catalog.pack.files.find(f => f.sha256 === digest);
    assets.push(await measure(file, () => loadModelBytes(file, digest, msg => {
      if (msg.includes("重试")) console.error(msg);
    }, catalog.pack)));
  }
} finally {
  globalThis.fetch = get;
}
console.log(JSON.stringify({site, sample, examples, assets,
  model_bytes:assets.reduce((n,a) => n + a.bytes, 0),
  model_ms:assets.reduce((n,a) => n + a.ms, 0)}, null, 2));
