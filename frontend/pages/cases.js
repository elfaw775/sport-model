// The Pages workbench keeps originals and their clinical record in one IndexedDB transaction.
import { detectorForSlot, getSlots, legacySlot } from "./detectors.js";
import { analyzeImages, commitAnalysis, analysisFor, caseSlot } from "./analysis.js";
import { editReview, exportReview } from "./review.js";
import { exportLayer } from "./layer-export.js";

const scope = new URL(self.registration.scope).pathname;
const running = new Set();
const projections = ["正位", "侧位", "斜位", "正位+侧位", "正位+斜位", "背内侧-掌外侧斜位", "背外侧-掌内侧斜位", "其他"];
const connections = new Map();

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

async function caseDetector(slotId, key) {
  // Catalog transport/integrity failures are not invalid user input.
  await getSlots();
  try { return await detectorForSlot(slotId, key); }
  catch (error) { fail(422, error.message); }
}

async function validateUpload(data, slotId = legacySlot) {
  const ids = data.getAll("slot_id"), keys = data.getAll("detector");
  if (ids.length > 1 || keys.length > 1) fail(422, "请指定一个有效的检查项目。");
  return caseDetector(ids.length ? ids[0] : slotId, keys[0]);
}

function idb(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function database(name) {
  if (!connections.has(name)) {
    const open = indexedDB.open(name, 2);
    open.onupgradeneeded = ({oldVersion}) => {
      if (oldVersion < 1) open.result.createObjectStore("cases", { keyPath:"number", autoIncrement:true });
      if (oldVersion < 2) {
        open.result.createObjectStore("horses", {keyPath:"id"});
        open.transaction.objectStore("cases").createIndex("horse_id", "horse_id");
      }
    };
    const ready = new Promise((resolve, reject) => {
      open.onblocked = () => {
        // A blocked open can still succeed after the other tab releases its connection.
        open.onsuccess = () => open.result.close();
        reject(Object.assign(new Error("病例库升级受阻，请刷新或关闭其他工作台标签页后重试。"), {status:409}));
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    connections.set(name,ready.then(db => {
      db.onversionchange = () => { db.close(); connections.delete(name); };
      return db;
    }).catch(error => { connections.delete(name); throw error; }));
  }
  return connections.get(name);
}

async function transact(name, mode, operation, withHorses = false) {
  const db = await database(name);
  const tx = db.transaction(withHorses ? ["cases","horses"] : "cases", mode);
  const settled = new Promise(resolve => {
    tx.oncomplete = () => resolve(null);
    tx.onabort = () => resolve(tx.error || new Error("病例保存中断，请重试"));
  });
  try {
    const result = await operation(tx.objectStore("cases"), withHorses ? tx.objectStore("horses") : null);
    const error = await settled;
    if (error) throw error;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* Transaction may have already rolled back. */ }
    await settled;
    if (error.name === "QuotaExceededError") fail(507, "当前浏览器存储空间不足，病例未保存");
    throw error;
  }
}

const formattedId = (number, guest) => (guest ? "GV-" : "EV-") + String(number).padStart(6, "0");
const horseCode = id => id ? "H-" + id.replaceAll("-", "").slice(0,6).toUpperCase() : null;
const imageURL = (id, imageId) => new URL("api/cases/" + id + "/images/" + imageId, self.registration.scope).pathname;
const byRecent = (a,b) => b.created_at.localeCompare(a.created_at) || b.number - a.number;

function caseNumber(identifier, guest) {
  const number = typeof identifier === "string" ? Number(identifier.slice(3)) : NaN;
  if (!Number.isSafeInteger(number) || number <= 0 || formattedId(number, guest) !== identifier) {
    fail(404, "未找到此病例");
  }
  return number;
}

async function requireHorse(horses, id) {
  if (typeof id !== "string" || !await idb(horses.getKey(id))) fail(404, "未找到此马匹档案");
  return id;
}

async function createHorse(horses, name, owner) {
  return idb(horses.add({id:crypto.randomUUID(), name, owner, created_at:new Date().toISOString()}));
}

async function pruneHorse(store, horses, id) {
  if (id && !await idb(store.index("horse_id").count(id))) await idb(horses.delete(id));
}

async function linkHorse(store, horses, record, id, followUp, guest) {
  if (id != null) {
    if (followUp != null) fail(422, "请只指定马匹档案或复查来源之一");
    return requireHorse(horses, id);
  }
  if (followUp == null) return createHorse(horses, record.horse_name, record.created_by);
  const old = await readRecord(store, caseNumber(followUp, guest), guest);
  if (old.horse_id) return requireHorse(horses, old.horse_id);
  old.horse_id = await createHorse(horses, old.horse_name, record.created_by);
  old.visit_revision++;
  old.evidence_revision++;
  await idb(store.put(old));
  return old.horse_id;
}

// Traverse linked visits once, retaining only summary fields, never a list of originals.
async function horseSummaries(store, horses, guest, q) {
  const term = (q || "").trim().toLowerCase();
  const matches = new Map();
  for (const {id,name,created_at} of await idb(horses.getAll())) {
    const code = horseCode(id);
    if (!term || name.toLowerCase().includes(term) || code.toLowerCase().includes(term)) {
      matches.set(id,{id,name,created_at,code,visit_count:0,last_verdict:null});
    }
  }
  if (!matches.size) return [];
  const request = store.index("horse_id").openCursor();
  for (let cursor = await idb(request); cursor; cursor = await idb(request)) {
    const item = matches.get(cursor.key);
    if (item) {
      const visit = cursor.value;
      item.visit_count++;
      const key = {created_at:visit.created_at, number:visit.number};
      if (!item.last || byRecent(key,item.last) < 0) {
        item.last = key;
        item.last_visit_at = visit.created_at;
        item.last_case_id = formattedId(visit.number,guest);
        item.last_slot_id = caseSlot(visit);
      }
      if (visit.status === "reviewed" && (!item.signed || byRecent(key,item.signed) < 0)) {
        item.signed = key;
        item.last_verdict = visit.report?.verdict ?? null;
      }
    }
    cursor.continue();
  }
  return [...matches.values()].filter(h => h.last).sort((a,b) => byRecent(a.last,b.last))
    .map(({last,signed,...item}) => item);
}

async function detail(store, record, guest, includeEvidence = false) {
  const result = publicCase(record,includeEvidence,guest);
  if (!record.horse_id) return result;
  const visits = await idb(store.index("horse_id").getAll(record.horse_id));
  result.horse_history = visits.filter(v => v.number !== record.number).sort(byRecent).map(v => {
    const id = formattedId(v.number,guest);
    return {id, created_at:v.created_at, status:v.status, slot_id:caseSlot(v), horse_name:v.horse_name,
      archived_at:v.archived_at, reviewed_at:v.reviewed_at, verdict:v.status === "reviewed" ? v.report?.verdict ?? null : null,
      primary_projection:v.images[0]?.projection ?? null, primary_image_url:v.images.length ? imageURL(id,"primary") : null};
  });
  return result;
}

function publicCase(record, includeEvidence, guest) {
  const { number, evidence_revision, signed_evidence, images, ...detail } = record;
  const id = formattedId(number, guest);
  const primary = images[0] || {};
  const publicImages = source => source.images.map(({blob, removed_annotations, ...image}) => ({
    ...image, analysis:analysisFor(source, image), url:imageURL(id,image.id)
  }));
  const result = {
    ...detail, slot_id: caseSlot(record), id, filename: primary.filename ?? null, projection: primary.projection ?? null,
    horse_id:record.horse_id ?? null, horse_code:horseCode(record.horse_id), horse_history:[],
    visit_revision:record.visit_revision ?? 0,
    width: primary.width ?? null, height: primary.height ?? null, quality_confirmed: !!primary.quality_confirmed,
    quality: primary.quality ?? null, metadata_reviewer: primary.metadata_reviewer ?? null,
    metadata_reviewed_at: primary.metadata_reviewed_at ?? null,
    images:publicImages(record)
  };
  if (includeEvidence && record.status === "analyzed") result.review_context = String(evidence_revision);
  if (includeEvidence && signed_evidence) {
    result.signed_evidence = {...signed_evidence, slot_id:caseSlot(signed_evidence), images:publicImages(signed_evidence)};
  }
  return result;
}

async function readRecord(store, number, guest) {
  const record = await idb(store.get(number));
  if (!record) fail(404, "未找到此病例");
  record.id = formattedId(number, guest);
  record.visit_revision ??= 0;
  record.evidence_revision ??= 0;
  return record;
}

function textField(value, maxLength, required = false) {
  if (typeof value !== "string" || value.length > maxLength || (required && !value.trim())) {
    fail(422, "请核对马匹名称、编号及备注");
  }
  return value.trim();
}

function blankRecord(horse, comment, user, slotId) {
  return {
    slot_id: slotId, horse_name: textField(horse, 80, true), comment: textField(comment, 4000),
    created_by: user.username, created_at: new Date().toISOString(), archived_at: null, visit_revision:0,
    status: "registered", images: [], has_image: false, detections: [], model: null,
    screening: null, threshold: null, analyzed_at: null, reviewer: null, review_note: null,
    reviewed_at: null, empty_review_confirmed: false, annotation_revision: 0, evidence_revision: 0,
    report: { findings: "", conclusion: "", author: null, updated_at: null, revision: 0 }
  };
}

function containsAnimation(buffer, mime) {
  const bytes = new DataView(buffer);
  if (mime === "image/webp") {
    // An animated WebP has an extended VP8X header with the animation flag set.
    return bytes.byteLength >= 21 && bytes.getUint32(12) === 0x56503858 && Boolean(bytes.getUint8(20) & 2);
  }
  // APNG declares its animation control chunk (acTL) before the first IDAT.
  for (let pos = 8; pos + 12 <= bytes.byteLength; pos += 12 + bytes.getUint32(pos)) {
    const type = bytes.getUint32(pos + 4);
    if (type === 0x6163544c) return bytes.getUint32(pos + 8) > 1;
    if (type === 0x49444154) break;
  }
  return false;
}

async function inspectUpload(form) {
  if (form.get("quality_confirmed") !== "true") fail(422, "请先确认影像质量");
  const projection = form.get("projection");
  if (!projections.includes(projection)) fail(422, "请选择投照方向");
  const file = form.get("image");
  if (!(file instanceof Blob) || !file.size) fail(422, "请选择影像");
  if (file.size > 10 * 1024 * 1024) fail(413, "文件不能超过 10 MiB");
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const header = String.fromCharCode(...bytes);
  let mime;
  if (header.startsWith("\x89PNG\r\n\x1a\n")) mime = "image/png";
  else if (header.startsWith("\xff\xd8\xff")) mime = "image/jpeg";
  else if (header.startsWith("RIFF") && header.slice(8) === "WEBP") mime = "image/webp";
  else fail(422, "请上传 PNG、JPEG 或 WebP 影像");
  if (mime !== "image/jpeg" && containsAnimation(await file.arrayBuffer(), mime)) fail(422, "请上传单帧影像");
  const blob = file.slice(0, file.size, mime);
  let bitmap;
  try { bitmap = await createImageBitmap(blob); }
  catch { fail(422, "无法读取影像，请重新选择完整的原片"); }
  const { width, height } = bitmap;
  bitmap.close();
  if (Math.max(width, height) > 8000 || width * height > 24000000) fail(413, "影像超过尺寸限制");
  return {
    blob, filename: String(file.name || "影像").split(/[\\/]/).pop().slice(0, 255) || "影像",
    projection, quality_confirmed: true, width, height, quality: "未确认",
    metadata_reviewer: null, metadata_reviewed_at: null, annotations: [], measurements: []
  };
}

function attach(record, image) {
  image.id = record.images.length ? String(record.images.length) : "primary";
  image.analysis = null;
  record.images.push(image);
  record.has_image = true;
  record.evidence_revision++;
  if (record.status === "registered") {
    record.status = "uploaded";
    record.archived_at = null;
  }
}

const json = (data, status = 200) => Response.json(data, {status, headers: {"Cache-Control": "no-store"}});

export async function handleCases(request, route, user, runInference, assertSession = async () => {}) {
  const guest = user.browser_guest === true;
  // Named demo members retain their existing shared database unchanged.
  const dbName = (guest ? "equivision-pages-guest-cases-v1:" : "equivision-pages-cases-v1:") + scope;
  const transaction = (mode, operation, withHorses) => transact(dbName, mode, operation, withHorses);
  const read = (store, number) => readRecord(store, number, guest);
  const project = (record, includeEvidence = false) => publicCase(record, includeEvidence, guest);
  // Write only to this request's workspace and only if its session is still current.
  const write = async (operation, withHorses) => {
    await assertSession();
    return transaction("readwrite", operation, withHorses);
  };
  const update = (number, change) => write(async store => {
    const record = await read(store, number);
    change(record);
    await idb(store.put(record));
    return detail(store,record,guest);
  });
  const path = route.split("?")[0];
  const [, , resource, identifier, ...parts] = path.split("/");
  const { method } = request;
  const query = new URL(request.url).searchParams;
  if (path === "/api/model-slots" && method === "GET") return json(await getSlots());
  if (path === "/api/horses" && method === "GET") {
    return json(await transaction("readonly", (store,horses) => horseSummaries(store,horses,guest,query.get("q")), true));
  }
  if (!identifier) {
    if (method === "POST" && (resource === "visits" || resource === "cases")) {
      let record, horseId, followUp;
      if (resource === "visits") {
        const data = await request.json();
        const slot = caseSlot(data);
        await caseDetector(slot);
        record = blankRecord(data.horse_name, data.comment ?? "", user, slot);
        horseId = data.horse_id;
        followUp = data.follow_up_of;
      } else {
        const data = await request.formData();
        const spec = await validateUpload(data);
        record = blankRecord(data.get("horse_name"), "", user, spec.slot_id);
        horseId = data.get("horse_id");
        followUp = data.get("follow_up_of");
        if (data.has("detector")) record.pending_detector = spec.key;
        attach(record, await inspectUpload(data));
      }
      return json(await write(async (store,horses) => {
        record.horse_id = await linkHorse(store,horses,record,horseId,followUp,guest);
        record.number = await idb(store.add(record));
        return detail(store,record,guest);
      }, true), 201);
    }
    if (resource === "cases" && method === "GET") {
      const rows = await transaction("readonly", store => idb(store.getAll()));
      return json(rows.reverse().map(row => project(row)));
    }
    fail(404, "未找到此操作");
  }
  if (resource !== "cases") fail(404, "未找到此病例");
  const number = caseNumber(identifier,guest);
  const [action, imageId, imageAction] = parts;
  const runningKey = dbName + identifier;
  if (method === "GET") {
    if (!parts.length) return json(await transaction("readonly", async store =>
      detail(store,await read(store,number),guest,query.get("include_signed_evidence") === "true")));
    const record = await transaction("readonly", store => read(store, number));
    if ((action === "image" && parts.length === 1) || (action === "images" && parts.length === 2)) {
      const image = record.images.find(im => im.id === (action === "image" ? "primary" : imageId));
      if (!image) fail(404, "未找到此影像");
      return new Response(image.blob, { headers: { "Content-Type": image.blob.type, "Cache-Control": "no-store" } });
    }
    if (action === "images" && imageAction === "layers" && parts.length === 4) {
      return exportLayer(record, imageId, parts[3]);
    }
    return exportReview(record, parts);
  }
  if (!parts.length && method === "DELETE") {
    await write(async (store,horses) => {
      const record = await read(store, number);
      await idb(store.delete(number));
      await pruneHorse(store,horses,record.horse_id);
    }, true);
    return new Response(null, { status: 204 });
  }
  if (!parts.length && method === "PATCH") {
    const data = await request.json();
    if (data.horse_name == null && data.comment == null && data.horse_id == null) fail(422, "请填写需要更新的资料");
    return json(await write(async (store,horses) => {
      const record = await read(store,number);
      if (data.visit_revision != null) {
        if (!Number.isSafeInteger(data.visit_revision) || data.visit_revision < 0) fail(422,"就诊版本无效");
        if (record.visit_revision !== data.visit_revision) fail(409,"就诊记录已变化，请刷新后核对");
      }
      const horse = data.horse_name == null ? record.horse_name : textField(data.horse_name, 80, true);
      const comment = data.comment == null ? record.comment : textField(data.comment, 4000);
      const old = record.horse_id;
      if (data.horse_id != null) record.horse_id = data.horse_id === ""
        ? await createHorse(horses,horse,user.username) : await requireHorse(horses,data.horse_id);
      if (old !== record.horse_id || record.horse_name !== horse || record.comment !== comment) record.evidence_revision++;
      Object.assign(record, {horse_name: horse, comment});
      record.visit_revision++;
      await idb(store.put(record));
      if (old !== record.horse_id) await pruneHorse(store,horses,old);
      return detail(store,record,guest);
    }, true));
  }
  // An older tab may still probe this endpoint before starting live inference.
  // An empty response tells that tab to use /analyze. Never read or write a case here.
  if (action === "analyze-samples" && method === "POST") return new Response(null, {status:204});
  if (action === "analyze" && method === "POST") {
    if (parts.length > 2 || (parts.length === 2 && !imageId)) fail(404, "定位器路径无效");
    if (running.has(runningKey)) fail(409, "本病例正在分析，请稍后查看。");
    running.add(runningKey);
    try {
      const current = await transaction("readonly", store => read(store, number));
      if (!current.images.length) fail(409, "请先上传用于分析的影像");
      if (current.status !== "uploaded") fail(409, "本病例已有分析结果");
      // The URL selects a model for the entire batch. No key = slot default.
      const spec = await caseDetector(caseSlot(current), imageId);
      const batch = await analyzeImages(current, spec, runInference);
      return json(await update(number, record => commitAnalysis(record, batch)));
    } finally {
      running.delete(runningKey);
    }
  }
  if (parts.length === 1 && method === "POST") {
    if (action === "archive") return json(await update(number, record => {
      if (record.has_image && record.status !== "reviewed") fail(409, "请先分析并签署复核报告");
      record.archived_at ??= new Date().toISOString();
    }));
    if (action === "images") {
      const data = await request.formData();
      const slot = await transaction("readonly", async store => caseSlot(await read(store, number)));
      const spec = await validateUpload(data, slot);
      if (spec.slot_id !== slot) fail(422, "影像与病例的检查项目不匹配。");
      const image = await inspectUpload(data);
      return json(await update(number, record => attach(record, image)), 201);
    }
  }
  const body = method === "DELETE" ? null : await request.json();
  const record = await update(number, r => editReview(r, parts, method, body, query, user, project));
  return json(record, method === "POST" && imageAction === "measurements" ? 201 : 200);
}
