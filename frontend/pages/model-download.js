import {sha256} from "./detectors.js";

const chunksURL = new URL("./models/chunks/", import.meta.url);
const MiB = 1024 * 1024;
const partSize = 4 * MiB;
const idleMs = 15000;

async function fetchChecked(url, signal, onRetry, consume, rangeStart = () => 0) {
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    const request = new AbortController();
    let idleTimer;
    function activity() {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => request.abort(new Error("连续 15 秒未收到数据")), idleMs);
    }
    activity();
    try {
      const start = rangeStart();
      const response = await fetch(url, {
        cache: start ? "no-store" : attempt === 1 ? "force-cache" : "reload",
        headers: start ? {Range:"bytes=" + start + "-"} : {},
        signal: AbortSignal.any([signal, request.signal])
      });
      if (!response.ok && !(start && response.status === 416)) throw new Error("HTTP " + response.status);
      return await consume(response, activity);
    } catch (error) {
      if (attempt >= 3 || signal.aborted) throw request.signal.reason ?? error;
      onRetry(attempt + 1);
    } finally {
      clearTimeout(idleTimer);
      request.abort();
    }
    await new Promise(resolve => setTimeout(resolve, attempt * 300));
  }
}

async function readManifest(filename, digest, signal, stage, pack) {
  function validate(data) {
    if (data?.file !== filename || data.sha256 !== digest || !Number.isSafeInteger(data.bytes) ||
        data.bytes <= 0 || data.bytes > 512 * MiB || !Array.isArray(data.parts) ||
        data.parts.length !== Math.ceil(data.bytes / partSize) ||
        !data.parts.every((part, i) => /^[a-f0-9]{64}$/.test(part?.sha256) &&
          part.bytes === Math.min(partSize, data.bytes - i * partSize))) throw new Error("分片清单无效");
    return data;
  }
  // New builds already pin the part list in the catalog. A complete local
  // import should not block on three extra manifest requests.
  if (pack) return validate(pack.files.find(entry => entry.sha256 === digest));
  return fetchChecked(new URL(digest + ".json", chunksURL), signal,
    attempt => stage("重试读取分片清单（" + attempt + "/3）"), async response => validate(await response.json()));
}

// The existing bare URL is reserved for SHA-verified parts. A partial prefix
// has a separate cache key and is never sent to the server or used on its own.
async function readPart(part, target, storage, signal, progress, retry) {
  const url = new URL(part.sha256 + ".bin", chunksURL);
  const prefix = new URL("?partial=1", url);
  const remove = key => storage?.delete(key).catch(() => {});
  const save = (key, bytes) => storage?.put(key, new Response(bytes)).catch(() => {});
  let offset = 0;
  if (storage) {
    try {
      const cached = await storage.match(url);
      if (cached) {
        const bytes = new Uint8Array(await cached.arrayBuffer());
        if (bytes.length === part.bytes && await sha256(bytes) === part.sha256) {
          target.set(bytes);
          return;
        }
        await remove(url);
      }
      const checkpoint = await storage.match(prefix);
      if (checkpoint) {
        const bytes = new Uint8Array(await checkpoint.arrayBuffer());
        if (bytes.length && bytes.length < part.bytes) {
          target.set(bytes);
          offset = bytes.length;
          progress(offset, 0, true);
        } else await remove(prefix);
      }
    } catch { /* Cache access is optional, including in private mode. */ }
  }
  let saved = offset, lastSaved = Date.now();
  async function checkpoint() {
    if (!storage || !offset || offset === saved || offset >= part.bytes) return;
    await save(prefix, target.subarray(0, offset));
    saved = offset;
    lastSaved = Date.now();
  }
  async function restart() {
    offset = saved = 0;
    progress(0, 0);
    await remove(prefix);
  }
  async function receive(response, activity) {
    if (response.status === 200) {
      // A server without Range support sent the entire file. Never append it.
      if (offset) await restart();
    } else if (response.status !== 206 || !offset ||
        response.headers.get("content-range") !== "bytes " + offset + "-" + (part.bytes - 1) + "/" + part.bytes) {
      await restart();
      throw new Error("续传范围无效");
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error("响应缺少数据");
    try {
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        if (!value.length) continue;
        activity();
        if (offset + value.length > part.bytes) {
          await restart();
          throw new Error("分片大小无效");
        }
        target.set(value, offset);
        offset += value.length;
        progress(offset, value.length);
        // Limit disk writes on fast links, but retain progress across refreshes
        // on slow ones. A dropped stream also saves its last bytes immediately.
        if (Date.now() - lastSaved >= 5000 && offset - saved >= 65536) await checkpoint();
      }
    } catch (error) {
      if (offset === part.bytes) await restart();
      else await checkpoint();
      throw error;
    } finally {
      reader.releaseLock();
    }
    if (offset !== part.bytes) {
      await checkpoint();
      throw new Error("分片接收中断");
    }
    if (await sha256(target) !== part.sha256) {
      await restart();
      throw new Error("分片校验失败");
    }
  }
  await fetchChecked(url, signal, attempt => retry(attempt, offset), receive, () => offset);
  await save(url, target);
  if (saved) await remove(prefix);
}

export async function loadModelBytes(filename, digest, stage, pack) {
  const controller = new AbortController();
  const {signal} = controller;
  try {
    stage("读取分片清单…");
    const manifest = await readManifest(filename, digest, signal, stage, pack);
    const buffer = new Uint8Array(manifest.bytes);
    let storage;
    try { storage = await globalThis.caches?.open("equivision-model-parts-v1"); }
    catch { /* The cache getter itself can throw when storage is disabled. */ }
    let nextPart = 0, verified = 0, transferred = 0, speed = "";
    const started = Date.now();
    let lastProgress = started;
    const receiving = new Map();
    const mib = n => (n / MiB).toFixed(1);
    const progress = () => {
      const received = verified + Array.from(receiving.values()).reduce((sum, n) => sum + n, 0);
      const percent = verified === manifest.bytes ? 100 : Math.min(99, Math.floor(received / manifest.bytes * 100));
      return "已接收 " + mib(received) + " / " + mib(manifest.bytes) + " MiB（" + percent +
        "%），已校验 " + mib(verified) + " MiB" + (verified === manifest.bytes ? "" : speed);
    };
    stage(progress());
    async function downloadParts() {
      while (nextPart < manifest.parts.length) {
        signal.throwIfAborted();
        const index = nextPart++;
        const part = manifest.parts[index];
        const target = buffer.subarray(index * partSize, index * partSize + part.bytes);
        await readPart(part, target, storage, signal, (offset, delta, resumed) => {
          receiving.set(index, offset);
          transferred += delta;
          const now = Date.now();
          if (resumed) stage(progress() + "，续传第 " + (index + 1) + " 片");
          if (!delta || now - lastProgress < 1000) return;
          const rate = transferred * 1000 / (now - lastProgress);
          speed = " · " + (rate < MiB ? (rate / 1024).toFixed(1) + " KiB/s" : mib(rate) + " MiB/s");
          if (rate < 65536 && now - started >= 10000) speed += "（网络较慢）";
          lastProgress = now;
          transferred = 0;
          stage(progress());
        }, (attempt, offset) => {
          stage(progress() + (offset ? "，续传" : "，重试") + "第 " + (index + 1) + " 片（" + attempt + "/3）");
        });
        signal.throwIfAborted();
        receiving.delete(index);
        verified += part.bytes;
        stage(progress());
      }
    }
    await Promise.all(Array.from({length: Math.min(4, manifest.parts.length)}, downloadParts));
    stage("校验完整模型…");
    if (await sha256(buffer) !== digest) throw new Error("完整模型 SHA-256 校验失败");
    return buffer;
  } finally {
    controller.abort();
  }
}
