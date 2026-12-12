import * as ort from "./ort/ort.wasm.min.mjs";
import {detector, detectorForSlot, getCatalog, sha256} from "./detectors.js";

ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.wasm.wasmPaths = new URL("./ort/", import.meta.url).href;
let screening;
let active;
let jobId;

const chunksURL = new URL("./models/chunks/", import.meta.url);
const partSize = 4 * 1024 * 1024;

async function fetchChecked(url, check, signal, onRetry, onBytes) {
  for (let attempt = 1; ; attempt++) {
    signal.throwIfAborted();
    const request = new AbortController();
    const requestSignal = AbortSignal.any([signal, request.signal]);
    let idleTimer, received = 0;
    function resetIdleTimer() {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => request.abort(new Error("连续 90 秒未收到数据")), 90000);
    }
    resetIdleTimer();
    try {
      const response = await fetch(url, {
        cache: attempt === 1 ? "force-cache" : "reload",
        signal: requestSignal
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      if (!response.body) throw new Error("响应缺少数据");
      const body = response.body.pipeThrough(new TransformStream({
        transform(chunk, output) {
          if (chunk.byteLength) {
            resetIdleTimer();
            received += chunk.byteLength;
            onBytes?.(received);
          }
          output.enqueue(chunk);
        },
        flush() { clearTimeout(idleTimer); }
      }), {signal: requestSignal});
      return await check(new Response(body));
    } catch (error) {
      if (attempt >= 3 || signal.aborted) throw error;
      onBytes?.(0);
      onRetry(attempt + 1);
    } finally {
      clearTimeout(idleTimer);
      request.abort();
    }
    await new Promise(resolve => setTimeout(resolve, attempt * 300));
  }
}

async function loadModelBytes(filename, digest, label) {
  const controller = new AbortController();
  const signal = controller.signal;
  const stage = message => self.postMessage({id:jobId, stage: label + " · " + message});
  try {
    stage("读取分片清单…");
    const manifest = await fetchChecked(new URL(digest + ".json", chunksURL), async response => {
      const data = await response.json();
      if (data.file !== filename || data.sha256 !== digest || !Number.isSafeInteger(data.bytes) ||
          data.bytes <= 0 || data.bytes > 512 * 1024 * 1024 || !Array.isArray(data.parts) ||
          data.parts.length !== Math.ceil(data.bytes / partSize) ||
          !data.parts.every((part, i) => /^[a-f0-9]{64}$/.test(part?.sha256) &&
            part.bytes === Math.min(partSize, data.bytes - i * partSize))) throw new Error("分片清单无效");
      return data;
    }, signal, attempt => stage("重试读取分片清单（" + attempt + "/3）"));

    const buffer = new Uint8Array(manifest.bytes);
    const storage = await self.caches?.open("equivision-model-parts-v1").catch(() => null);
    let nextPart = 0, verified = 0, lastProgress = 0;
    const receiving = new Map();
    const progress = () => {
      const partial = Array.from(receiving.values()).reduce((sum, n) => sum + n, 0);
      const checked = "已校验 " + (verified / 1048576).toFixed(1) + " / " +
        (manifest.bytes / 1048576).toFixed(1) + " MiB（" + Math.floor(verified / manifest.bytes * 100) + "%）";
      return partial ? checked + "，正在接收 " + (partial / 1048576).toFixed(1) + " MiB" : checked;
    };
    stage(progress());
    async function downloadParts() {
      while (nextPart < manifest.parts.length) {
        signal.throwIfAborted();
        const index = nextPart++;
        const part = manifest.parts[index];
        const url = new URL(part.sha256 + ".bin", chunksURL);
        async function verify(response) {
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.length !== part.bytes || await sha256(bytes) !== part.sha256) throw new Error("分片校验失败");
          return bytes;
        }
        let bytes;
        if (storage) {
          try {
            const cached = await storage.match(url);
            if (cached) bytes = await verify(cached);
          } catch {
            await storage.delete(url).catch(() => {});
          }
        }
        if (!bytes) {
          bytes = await fetchChecked(url, verify, signal,
            attempt => stage(progress() + "，重试第 " + (index + 1) + " 片（" + attempt + "/3）"),
            received => {
              receiving.set(index, received);
              if (Date.now() - lastProgress >= 1000) {
                lastProgress = Date.now();
                stage(progress());
              }
            });
          if (storage) await storage.put(url, new Response(bytes)).catch(() => {});
          receiving.delete(index);
        }
        signal.throwIfAborted();
        buffer.set(bytes, index * partSize);
        verified += bytes.length;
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

async function loadSession(filename, digest, label) {
  let buffer;
  try {
    buffer = await loadModelBytes(filename, digest, label);
  } catch (error) {
    throw new Error(label + "下载或完整性校验失败。请检查网络后重试。（" + error.message + "）");
  }
  self.postMessage({id:jobId, stage:"正在启动 " + label + "…"});
  try {
    return await ort.InferenceSession.create(buffer, {executionProviders:["wasm"]});
  } catch (error) {
    throw new Error(label + "浏览器运行时启动失败，请检查网络并关闭占用内存的标签页后重试。（" + error.message + "）");
  }
}

async function loadScreening() {
  self.postMessage({id:jobId, stage:"正在读取筛查模型配置…"});
  const catalog = await getCatalog();
  let manifest = catalog.screening;
  if (!manifest) {
    // Compatibility with the original single-screening-model catalog.
    const response = await fetch(new URL("./models/dinov2-fetlock-84.json", import.meta.url), {signal:AbortSignal.timeout(30000)});
    if (!response.ok) throw new Error("筛查模型配置读取失败，HTTP " + response.status);
    manifest = await response.json();
    if (manifest.file !== "dinov2-fetlock-84.onnx" ||
        manifest.model_id !== "DINOv2-Small-refit84@" + catalog.screening_sha256.slice(0,12)) {
      throw new Error("历史筛查模型配置无效");
    }
  }
  if (!manifest.model_id || !manifest.file || manifest.sha256 !== catalog.screening_sha256 ||
      !(manifest.threshold > 0 && manifest.threshold < 1)) throw new Error("整片筛查配置无效");
  const dino = await loadSession(manifest.file, manifest.sha256, "DINOv2 筛查模型");
  return {dino, manifest};
}

function roundEven(value) {
  const floor = Math.floor(value);
  return value - floor === 0.5 ? floor + floor % 2 : Math.round(value);
}

function layout(image, edge) {
  const scale = edge / Math.max(image.width, image.height);
  const width = Math.max(1, roundEven(image.width * scale));
  const height = Math.max(1, roundEven(image.height * scale));
  return {width, height, left: Math.floor((edge - width) / 2), top: Math.floor((edge - height) / 2)};
}

// Pillow uses a widened bicubic kernel for downsampling and rounds to 8 bits after each pass.
function cubicAxis(src, dst) {
  const scale = src / dst, stretch = Math.max(1, scale);
  return Array.from({length:dst}, (_, out) => {
    const center = (out + 0.5) * scale;
    const start = Math.max(0, Math.floor(center - 2 * stretch + 0.5));
    const end = Math.min(src, Math.floor(center + 2 * stretch + 0.5));
    const weights = Array.from({length:end-start}, (_, i) => {
      const x = Math.abs((start + i + 0.5 - center) / stretch);
      if (x < 1) return (1.5 * x - 2.5) * x * x + 1;
      return x < 2 ? -0.5 * (x - 1) * (x - 2) ** 2 : 0;
    });
    const sum = weights.reduce((a,b) => a+b, 0);
    return {start, weights:weights.map(w => Math.round(w / sum * 4194304))};
  });
}

function resample(data, offset, stride, weights) {
  let sum = 2097152;
  for (const weight of weights) { sum += weight * data[offset]; offset += stride; }
  return Math.max(0, Math.min(255, Math.floor(sum / 4194304)));
}

function resizeAxis(data, width, height, axis, horizontal) {
  const outWidth = horizontal ? axis.length : width, outHeight = horizontal ? height : axis.length;
  if (outWidth === width && outHeight === height) return data;
  const result = new Uint8Array(outWidth * outHeight);
  for (let y=0; y<outHeight; y++) {
    for (let x=0; x<outWidth; x++) {
      const {start, weights} = axis[horizontal ? x : y];
      const offset = horizontal ? y*width+start : start*width+x;
      result[y*outWidth+x] = resample(data, offset, horizontal ? 1 : width, weights);
    }
  }
  return result;
}

function screeningTensor(image) {
  const edge = 336, plane = edge * edge;
  const {width, height, top, left} = layout(image, edge);
  const gray = new Uint8Array(image.width * image.height);
  for (let p = 0; p < gray.length; p++) {
    const i = p * 4;
    gray[p] = (19595*image.data[i] + 38470*image.data[i+1] + 7471*image.data[i+2] + 32768) >> 16;
  }
  const xAxis = cubicAxis(image.width, width), yAxis = cubicAxis(image.height, height);
  // Pillow 13 changes pass order for tall images. The intermediate 8-bit rounding matters.
  const verticalFirst = image.height > height && image.height-height > 2*(image.width-width);
  const scaled = verticalFirst
    ? resizeAxis(resizeAxis(gray, image.width, image.height, yAxis, false), image.width, height, xAxis, true)
    : resizeAxis(resizeAxis(gray, image.width, image.height, xAxis, true), width, image.height, yAxis, false);
  const padded = new Uint8Array(plane);
  for (let y=0; y<height; y++) {
    padded.set(scaled.subarray(y*width,(y+1)*width),(top+y)*edge+left);
  }
  const mean = [.485,.456,.406], std = [.229,.224,.225], values = new Float32Array(3*plane);
  for (let c=0; c<3; c++) {
    const normalized = Float32Array.from({length:256}, (_,v) =>
      Math.fround(Math.fround(v/255) - Math.fround(mean[c])) / Math.fround(std[c]));
    for (let i=0; i<plane; i++) values[c*plane+i] = normalized[padded[i]];
  }
  return new ort.Tensor("float32", values, [1,3,edge,edge]);
}

function linearAxis(src, dst) {
  return Array.from({length:dst}, (_,i) => {
    const center = Math.fround((i+.5)*src/dst-.5);
    const index = Math.floor(center);
    return {a:Math.max(0, index), b:Math.min(src-1, index+1), fraction:roundEven((center-index)*2048)};
  });
}

function detectionTensor(image, box) {
  const edge = 640, plane = edge * edge;
  const values = new Float32Array(3 * plane).fill(114/255);
  const xs = linearAxis(image.width, box.width), ys = linearAxis(image.height, box.height);
  for (let y=0; y<box.height; y++) {
    const rows = ys[y];
    for (let x=0; x<box.width; x++) {
      const cols = xs[x];
      const dst = (y+box.top)*edge+x+box.left;
      for (let c=0; c<3; c++) {
        const top = (rows.a*image.width)*4+c, bottom = (rows.b*image.width)*4+c;
        const f = cols.fraction;
        const upper = (2048-f)*image.data[top+4*cols.a]+f*image.data[top+4*cols.b];
        const lower = (2048-f)*image.data[bottom+4*cols.a]+f*image.data[bottom+4*cols.b];
        // OpenCV's 8-bit linear resize uses 11-bit axis coefficients and rounding per row.
        const u = ((2048-rows.fraction)*(upper >> 4)) >> 16;
        const l = (rows.fraction*(lower >> 4)) >> 16;
        values[c*plane+dst] = ((u+l+2) >> 2)/255;
      }
    }
  }
  return new ort.Tensor("float32", values, [1,3,edge,edge]);
}

function overlap(a,b) {
  const area = box => (box.x2-box.x1)*(box.y2-box.y1);
  const w = Math.max(0,Math.min(a.x2,b.x2)-Math.max(a.x1,b.x1));
  const h = Math.max(0,Math.min(a.y2,b.y2)-Math.max(a.y1,b.y1));
  return w*h / (area(a)+area(b)-w*h);
}

function decode(output, image, box, threshold) {
  if (output.dims.length !== 3 || output.dims[0] !== 1 || output.dims[1] !== 5 || output.dims[2] !== 8400) throw new Error("定位模型输出格式无效");
  const data = output.data, count = output.dims[2], candidates = [], kept = [];
  for (let i=0; i<count; i++) {
    const score = data[4*count+i];
    if (!(score >= threshold && Number.isFinite(score))) continue;
    const x = data[i], y = data[count+i], w = data[2*count+i], h = data[3*count+i];
    if (w>0 && h>0 && [x,y,w,h].every(Number.isFinite)) candidates.push({x1:x-w/2, y1:y-h/2, x2:x+w/2, y2:y+h/2, score});
  }
  candidates.sort((a,b) => b.score-a.score);
  for (const candidate of candidates) {
    if (!kept.some(prior => overlap(prior,candidate) > .7)) kept.push(candidate);
  }
  const unscale = (x, pad, length, original) => Math.max(0, Math.min(original,(x-pad)*original/length));
  return kept.map(b => ({
    x1:unscale(b.x1,box.left,box.width,image.width), x2:unscale(b.x2,box.left,box.width,image.width),
    y1:unscale(b.y1,box.top,box.height,image.height), y2:unscale(b.y2,box.top,box.height,image.height), score:b.score
  })).filter(b => b.x2>b.x1 && b.y2>b.y1);
}

// All requests run through the serial chain below. Never release a session during run().
async function prepare(key) {
  const spec = await detector(key);
  await detectorForSlot(spec.slot_id, spec.key);
  screening ??= await loadScreening();
  if (active?.spec.key !== spec.key) {
    if (active) {
      const previous = active;
      active = undefined;
      await previous.yolo.release();
      self.postMessage({id:jobId, stage:"已释放 " + previous.spec.label + " 定位模型"});
    }
    const yolo = await loadSession(spec.filename, spec.sha256, spec.label);
    active = {spec, yolo};
  }
  return {...screening, ...active};
}

async function infer(blob, key) {
  const {dino, yolo, manifest, spec} = await prepare(key);
  const bitmap = await createImageBitmap(blob, {imageOrientation:"from-image", colorSpaceConversion:"none"});
  let image;
  try {
    if (Math.max(bitmap.width, bitmap.height) > 8000 || bitmap.width*bitmap.height > 24000000) throw new Error("影像尺寸超过限制");
    const context = new OffscreenCanvas(bitmap.width,bitmap.height).getContext("2d", {willReadFrequently:true});
    context.drawImage(bitmap,0,0);
    image = context.getImageData(0,0,bitmap.width,bitmap.height);
  } finally {
    bitmap.close();
  }
  const score = Number((await dino.run({pixel_values:screeningTensor(image)})).film_score.data[0]);
  if (!Number.isFinite(score) || score < 0 || score > 1) throw new Error("整片模型输出无效");
  const box = layout(image,640);
  const output = await yolo.run({[yolo.inputNames[0]]:detectionTensor(image,box)});
  return {screening:{model:manifest.model_id, score, threshold:manifest.threshold, predicted_positive:score >= manifest.threshold},
    detections:decode(output[yolo.outputNames[0]], image, box, spec.threshold),
    model:spec.model_id, sha256:spec.sha256, threshold:spec.threshold};
}

let pending = Promise.resolve();
self.onmessage = ({data:{id,type,blob,key}}) => {
  pending = pending.then(async () => {
    jobId = id;
    try {
      if (type === "prepare") { await prepare(key); self.postMessage({id, result:true}); }
      else self.postMessage({id, result:await infer(blob,key)});
    }
    catch (error) { self.postMessage({id, error: error instanceof Error ? error.message : String(error)}); }
  });
};
