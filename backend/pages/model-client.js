// One pair of model sessions per open page. Site startup itself does not download weights.
import { getCatalog } from "./detectors.js";

const prepareMs = 3 * 60_000;
const silentMs = 90_000;
const retryLabel = "自动重试 1/1 · ";

let worker;
let idleTimer;
let preparation, preparedKey;
let stage = "";
const jobs = new Map();
const listeners = new Set();

function announce(text) {
  stage = text;
  for (const update of listeners) update(text);
}

function discardWorker() {
  clearTimeout(idleTimer);
  const previous = worker;
  worker = undefined;
  previous?.terminate();
}

function reset(reason) {
  discardWorker();
  preparation = preparedKey = undefined;
  for (const job of jobs.values()) {
    clearTimeout(job.deadline);
    job.reject(reason);
  }
  jobs.clear();
  announce(reason.message);
}

function timedOut(source, reason) {
  if (source !== worker || !jobs.size) return;
  const [job] = jobs.values();
  // Only replace a lone preparation. Never replay a film or a mixed queue.
  if (!preparingOnly() || job.key !== preparedKey) {
    return reset(new Error(reason + "，请重试。"));
  }
  if (job.retried) {
    return reset(new Error("自动重试后" + reason + "。请检查网络后手动重试，或导入离线模型包。"));
  }
  clearTimeout(job.deadline);
  jobs.clear();
  discardWorker();
  // The shared promise adopts the new request. Keep all waiters and the
  // content-addressed cache, but give the new worker a fresh ID and timers.
  job.resolve(request("prepare", job.key, undefined, true));
  announce(retryLabel + reason + "，正在重新准备模型并检查缓存…");
}

function watchWorker() {
  clearTimeout(idleTimer);
  const source = worker;
  if (jobs.size) idleTimer = setTimeout(() => timedOut(source, "模型连续 90 秒没有响应"), silentMs);
}

function startWorker() {
  const source = new Worker(new URL("./inference.js", import.meta.url), {type:"module"});
  source.onerror = () => {
    if (source === worker) reset(new Error("浏览器模型程序载入失败，请检查网络后重试。"));
  };
  source.onmessageerror = () => {
    if (source === worker) reset(new Error("无法读取模型程序的消息，请重试。"));
  };
  source.onmessage = ({data}) => {
    if (source !== worker) return;
    const job = jobs.get(data.id);
    if (!job) return;
    if (data.stage) {
      watchWorker();
      if (job.key === preparedKey) announce((job.retried ? retryLabel : "") + data.stage);
      return;
    }
    // A native request timeout can arrive before either watchdog fires.
    // Accept the message-only format from older workers during a rollout.
    const timeout = data.errorName === "TimeoutError" || /^signal timed out\.?$/i.test(data.error);
    if (timeout && job.type === "prepare") return timedOut(source, "模型准备超时");
    clearTimeout(job.deadline);
    jobs.delete(data.id);
    watchWorker();
    if (timeout) job.reject(new Error("本机推理超时，请重新开始分析。"));
    else if (data.error) job.reject(new Error(data.error));
    else job.resolve(data.result);
  };
  return source;
}

function request(type, key, blob, retried = false) {
  return new Promise((resolve, reject) => {
    worker ??= startWorker();
    const source = worker;
    const id = crypto.randomUUID();
    // Progress resets the silence timer, never the per-attempt deadline.
    const deadline = type === "prepare" ? setTimeout(() => {
      if (jobs.has(id)) timedOut(source, "准备模型已满 3 分钟");
    }, prepareMs) : undefined;
    jobs.set(id, {resolve, reject, type, key, deadline, retried});
    try {
      source.postMessage({id,type,key,blob});
      if (jobs.size === 1) watchWorker();
    }
    catch (error) { clearTimeout(deadline); jobs.delete(id); reject(error); }
  });
}

function preparingOnly() {
  return jobs.size === 1 && jobs.values().next().value.type === "prepare";
}

export function stopPreparation() {
  if (preparingOnly()) {
    reset(new Error("已停止准备模型。下次可以从浏览器保留的分片继续。"));
  }
}

export async function prepareModels(update, key) {
  if (key === undefined) key = (await getCatalog()).default;
  if (key !== preparedKey) {
    // A newly selected detector supersedes a preload, never an active analysis.
    if (preparingOnly()) {
      reset(new Error("已切换模型，上一轮准备已停止。"));
    }
    stage = "";
    preparedKey = key;
    preparation = undefined;
    listeners.clear();
  }
  if (update) {
    listeners.add(update);
    update(stage || "正在准备模型…");
  }
  try {
    if (preparation) return await preparation;
    const current = request("prepare", key).then(() => {
      if (key === preparedKey) announce("两个模型已就绪，可以分析。");
    }).catch(error => {
      // ORT retains a failed WebAssembly initialization within a worker. Retry with a fresh one.
      if (preparation === current) reset(error);
      throw error;
    });
    preparation = current;
    await current;
  } finally {
    if (update) listeners.delete(update);
  }
}

export async function analyzeFilm(blob, key, update) {
  await prepareModels(update, key);
  return request("analyze", key, blob);
}
