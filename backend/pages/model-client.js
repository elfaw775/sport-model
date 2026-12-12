// One pair of model sessions per open page. Site startup itself does not download weights.
import { getCatalog } from "./detectors.js";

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

function reset(reason) {
  clearTimeout(idleTimer);
  worker?.terminate();
  worker = undefined;
  preparation = preparedKey = undefined;
  for (const job of jobs.values()) job.reject(reason);
  jobs.clear();
  announce(reason.message);
}

// Jobs execute serially in one worker. A stalled ORT call (including during
// preload) must not strand the whole queue, and downloads can report progress.
function watchWorker() {
  clearTimeout(idleTimer);
  if (jobs.size) idleTimer = setTimeout(() => reset(new Error("模型长时间没有响应，请重试。")), 230000);
}

function request(type, key, blob) {
  return new Promise((resolve, reject) => {
    if (!worker) {
      worker = new Worker(new URL("./inference.js", import.meta.url), {type:"module"});
      worker.onerror = () => reset(new Error("浏览器模型程序载入失败，请检查网络后重试。"));
      worker.onmessageerror = () => reset(new Error("无法读取模型程序的消息，请重试。"));
      worker.onmessage = ({data}) => {
        const job = jobs.get(data.id);
        if (!job) return;
        if (data.stage) {
          watchWorker();
          if (job.key === preparedKey) announce(data.stage);
          return;
        }
        jobs.delete(data.id);
        watchWorker();
        if (data.error) job.reject(new Error(data.error));
        else job.resolve(data.result);
      };
    }
    const id = crypto.randomUUID();
    jobs.set(id, {resolve,reject,key});
    try {
      worker.postMessage({id,type,key,blob});
      if (jobs.size === 1) watchWorker();
    }
    catch (error) { jobs.delete(id); reject(error); }
  });
}

export async function prepareModels(update, key) {
  if (key === undefined) key = (await getCatalog()).default;
  if (key !== preparedKey) {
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
    preparation ??= request("prepare", key).then(() => {
      if (key === preparedKey) announce("两个模型已就绪，可以分析。");
    }).catch(error => {
      // ORT retains a failed WebAssembly initialization within a worker. Retry with a fresh one.
      reset(error);
      throw error;
    });
    await preparation;
  } finally {
    if (update) listeners.delete(update);
  }
}

export async function analyzeFilm(blob, key, update) {
  await prepareModels(update, key);
  return request("analyze", key, blob);
}
