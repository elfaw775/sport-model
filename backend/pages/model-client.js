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
  for (const job of jobs.values()) {
    clearTimeout(job.deadline);
    job.reject(reason);
  }
  jobs.clear();
  announce(reason.message);
}

// Jobs execute serially in one worker. A stalled ORT call (including during
// preload) must not strand the whole queue, and downloads can report progress.
function watchWorker() {
  clearTimeout(idleTimer);
  if (jobs.size) idleTimer = setTimeout(() => reset(new Error("模型长时间没有响应，请重试。")), 90000);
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
        clearTimeout(job.deadline);
        jobs.delete(data.id);
        watchWorker();
        if (data.error) job.reject(new Error(data.error));
        else job.resolve(data.result);
      };
    }
    const id = crypto.randomUUID();
    // Progress resets the idle watchdog, never the total preparation budget.
    const deadline = type === "prepare" ? setTimeout(() => reset(new Error(
      "模型准备已超过 5 分钟。可从已缓存的分片继续，或导入离线模型包。"
    )), 300000) : undefined;
    jobs.set(id, {resolve,reject,key,deadline});
    try {
      worker.postMessage({id,type,key,blob});
      if (jobs.size === 1) watchWorker();
    }
    catch (error) { clearTimeout(deadline); jobs.delete(id); reject(error); }
  });
}

export function stopPreparation() {
  if (jobs.size) reset(new Error("已停止准备模型。下次可以从浏览器保留的分片继续。"));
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
