import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";
import {unzipSync} from "fflate";
import {catalogPins} from "./catalog-fixture.mjs";

const slot = "fetlock-fracture";
const spec = {slot_id:slot, key:"v2", sha256:"1".repeat(64), model_id:"locator@1", threshold:.2, nms_iou:.5};
const screening = {model_id:"screen@2", threshold:.3};
const body = JSON.stringify({screening});

// Map build-time paths to the same code the Pages packager would copy.
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "./model-pins.js") return catalogPins(body);
    if (name === "./vendor/fflate.js") return next("fflate", context);
    if (name === "./static/polygon.js") return next("../static/polygon.js", context);
    return next(name, context);
  }
});
const {analyzeImages, commitAnalysis, analysisFor} = await import("../pages/analysis.js");
const {editReview, exportReview} = await import("../pages/review.js");
const {exportLayer} = await import("../pages/layer-export.js");
hooks.deregister();

function visit() {
  return {
    id:"EV-000001", slot_id:slot, status:"uploaded", evidence_revision:4, annotation_revision:0,
    report:{revision:0}, pending_detector:"v2", detections:[], model:null,
    images:["primary","1"].map(id => ({
      id, filename:id+".jpg", width:64, height:48, measurements:[], annotations:[],
      blob:new Blob([id], {type:"image/jpeg"})
    }))
  };
}

const output = index => ({
  model:spec.model_id, threshold:spec.threshold, nms_iou:spec.nms_iou, sha256:spec.sha256,
  screening:{model:screening.model_id, score:index===1 ? .1 : .8, threshold:screening.threshold, predicted_positive:index!==1},
  detections:index===1 ? [] : [{x1:1,y1:2,x2:12,y2:20,score:.65}]
});
const predict = (_blob, _key, progress) => output(progress.index);

test("runs serially and publishes all films together with primary-only v1 fields", async () => {
  const record = visit(), calls = [];
  let active = 0;
  const batch = await analyzeImages(record,spec,async (blob,key,info) => {
    assert.equal(++active,1);
    assert.equal(info.caseId,record.id);
    assert.equal(info.total,2);
    calls.push([await blob.text(),key,info.index]);
    active--;
    return output(info.index);
  });
  assert.deepEqual(calls,[["primary","v2",1],["1","v2",2]]);
  assert.equal(record.images[0].analysis,undefined);
  commitAnalysis(record,batch);
  assert.equal(record.status,"analyzed");
  assert.equal(record.evidence_revision,5);
  assert.equal(record.pending_detector,undefined);
  assert.deepEqual(record.detections,[]);
  assert.deepEqual(record.screening,output(1).screening);
  for (const [i,image] of record.images.entries()) {
    assert.deepEqual(image.analysis,{...output(i+1),slot_id:slot,detector:"v2",source:"browser-live",analyzed_at:record.analyzed_at});
  }
  assert.throws(()=>commitAnalysis(record,batch),{status:409});
});

test("a failed or unverified second result discards the whole batch", async () => {
  for (const bad of [
    ()=>{ throw new Error("offline"); },
    data=>data.sha256="bad",
    data=>data.screening.threshold=.31,
    data=>data.nms_iou=.7,
    data=>data.screening.predicted_positive=false,
    data=>data.detections[0].y2=49
  ]) {
    const record=visit();
    await assert.rejects(analyzeImages(record,spec,(_blob,_key,{index})=>{
      const result=output(index);
      if(index===2) bad(result);
      return result;
    }),{message:/第 2 张/,status:503});
    assert.equal(record.status,"uploaded");
    assert.equal(record.images.some(im=>im.analysis),false);
    assert.equal(record.pending_detector,"v2");
  }
});

test("human draft survives analysis failure, concurrent save and successful retry", async () => {
  const record=visit(), author={display_name:"测试"};
  const draft={findings:"人工先看原片",conclusion:"待核对",revision:0};
  const save=body=>editReview(record,["report"],"PUT",body,null,author);
  const sign=()=>editReview(record,["review"],"POST",{...draft,revision:record.report.revision},null,author);
  save(draft);
  assert.equal(record.evidence_revision,4);
  assert.throws(sign,{status:409});
  await assert.rejects(exportReview(record,["report","download"]),{status:409});
  await assert.rejects(analyzeImages(record,spec,()=>{throw new Error("offline");}),{status:503});
  assert.equal(record.report.findings,draft.findings);
  let finish;
  const pending=new Promise(resolve=>{finish=resolve;});
  const retry=analyzeImages(record,spec,async (...args)=>{await pending;return predict(...args);});
  const during={...draft,findings:"分析期间继续写",revision:1};
  save(during);
  assert.throws(()=>save(draft),{status:409});
  assert.equal(record.evidence_revision,4);
  assert.equal(record.status,"uploaded");
  finish();
  commitAnalysis(record,await retry);
  assert.equal(record.status,"analyzed");
  assert.equal(record.evidence_revision,5);
  assert.equal(record.report.findings,during.findings);
  assert.equal(record.report.revision,2);
});

test("evidence edits, slot changes or new/reordered images reject stale results", async () => {
  const batch=await analyzeImages(visit(),spec,predict);
  for (const change of [r=>r.evidence_revision++, r=>r.slot_id="other", r=>r.images.reverse(), r=>r.images.push({id:"2"})]) {
    const record=visit();
    change(record);
    assert.throws(()=>commitAnalysis(record,batch),{status:409});
    assert.equal(record.status,"uploaded");
    assert.equal(record.images.some(im=>im.analysis),false);
  }
});

test("signed exports keep per-film results and exclude later attachments", async () => {
  const record=visit();
  commitAnalysis(record,await analyzeImages(record,spec,predict));
  editReview(record,["review"],"POST",{revision:0,findings:"核对",conclusion:""},null,
    {display_name:"测试"}, ({images,...meta})=>({...meta,images:images.map(({blob,...im})=>im)}));
  record.images[1].analysis.detections=[];
  record.images.push({id:"2",filename:"later.jpg",analysis:null});
  assert.equal(record.signed_evidence.slot_id,slot);
  const report=await (await exportReview(record,["report","download"])).text();
  assert.match(report,/primary\.jpg[\s\S]+0 个[\s\S]+1\.jpg[\s\S]+1 个/);
  assert.equal(report.match(/本机实时推理/g)?.length, 2);
  assert.doesNotMatch(report,/later\.jpg/);
  for (const [id,n] of [["primary",0],["1",1]]) {
    const zip=await exportLayer(record,id,"ai.zip");
    const files=unzipSync(new Uint8Array(await zip.arrayBuffer()));
    const labels=JSON.parse(new TextDecoder().decode(files["annotations/instances_default.json"]));
    assert.equal(labels.info.detector_sha256,spec.sha256);
    assert.equal(labels.info.slot_id,slot);
    assert.equal(labels.annotations.length,n);
    if(n) assert.equal(labels.annotations[0].attributes.source,"ai");
  }
});

test("old results stay on primary only and never inherit current model provenance", () => {
  const record=visit();
  delete record.slot_id;
  Object.assign(record,output(2));
  assert.equal(analysisFor(record,record.images[0]).sha256,null);
  assert.equal(analysisFor(record,record.images[0]).slot_id,slot);
  assert.equal(analysisFor(record,record.images[1]),null);
  assert.equal(record.images[0].analysis,undefined);
});

// Isolate the module's cached preparation and worker for each fake-clock scenario.
async function fakeClient(t) {
  const client = await import("../pages/model-client.js?test=" + encodeURIComponent(t.name));
  const workers = [];
  t.mock.timers.enable({apis:["setTimeout"]});
  const previous = globalThis.Worker;
  t.after(() => {
    if (previous === undefined) delete globalThis.Worker;
    else globalThis.Worker = previous;
  });
  globalThis.Worker = class {
    requests = [];
    terminated = false;
    constructor() { workers.push(this); }
    postMessage(message) { this.requests.push(message); }
    terminate() { this.terminated = true; }
    reply(data) { this.onmessage?.({data:{id:this.requests.at(-1).id,...data}}); }
  };
  // Flush promise continuations after each tick without advancing the fake clock.
  async function tick(ms) {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  }
  return {...client, workers, tick};
}

test("180s preparation cap survives progress, shares one retry and runs inference once", async t => {
  const {prepareModels, analyzeFilm, workers, tick} = await fakeClient(t);
  const statuses = [[], []];
  const preload = prepareModels(msg => statuses[0].push(msg), "v2");
  const blob = new Blob(["film"]);
  const analysis = analyzeFilm(blob, "v2", msg => statuses[1].push(msg));
  await tick(0);
  const first = workers[0];
  for (let i = 0; i < 2; i++) {
    await tick(70000);
    first.reply({stage:"仍有少量数据"});
  }
  await tick(39999);
  assert.equal(first.terminated,false);
  await tick(1);
  assert.equal(first.terminated,true);
  assert.equal(workers.length,2);
  const retry = workers[1];
  for (const history of statuses) assert.ok(history.some(text => text.includes("自动重试")));
  assert.deepEqual(workers.map(w => w.requests.map(r => [r.type,r.key])),[[["prepare","v2"]],[["prepare","v2"]]]);
  first.reply({result:true});
  first.onerror?.(new Error("late error"));
  first.onmessageerror?.(new Error("late message error"));
  await tick(1);
  assert.equal(retry.terminated,false);
  assert.equal(retry.requests.length,1);
  retry.reply({result:true});
  await preload;
  await tick(0);
  assert.deepEqual(retry.requests.map(r => r.type),["prepare","analyze"]);
  assert.equal(retry.requests[1].blob,blob);
  retry.reply({result:output(1)});
  assert.deepEqual(await analysis,output(1));
  await tick(360000);
  assert.equal(retry.terminated,false);
  assert.equal(workers.length,2);
});

test("90s of silence retries once, then releases the preparation for a manual retry", async t => {
  const {prepareModels, workers, tick} = await fakeClient(t);
  const failed = assert.rejects(prepareModels(undefined,"v2"),/重试/);
  await tick(30000);
  workers[0].reply({stage:"已校验 33%"});
  await tick(89999);
  assert.equal(workers[0].terminated,false);
  await tick(1);
  assert.equal(workers[0].terminated,true);
  assert.equal(workers.length,2);
  await tick(89999);
  assert.equal(workers[1].terminated,false);
  await tick(1);
  await failed;
  assert.equal(workers[1].terminated,true);
  await tick(360000);
  assert.equal(workers.length,2);
  const manual = prepareModels(undefined,"v2");
  await tick(0);
  workers[2].reply({result:true});
  await manual;
});

test("progress cannot extend the second 180s window into a third attempt", async t => {
  const {prepareModels, workers, tick} = await fakeClient(t);
  const failed = assert.rejects(prepareModels(undefined,"v2"),/重试/);
  for (let attempt = 0; attempt < 2; attempt++) {
    for (let minute = 0; minute < 2; minute++) {
      await tick(60000);
      workers[attempt].reply({stage:"下载中"});
    }
    await tick(59999);
    assert.equal(workers[attempt].terminated,false);
    await tick(1);
    assert.equal(workers[attempt].terminated,true);
  }
  await failed;
  assert.equal(workers.length,2);
});

test("intentional stops and failed integrity checks never retry automatically", async t => {
  const {prepareModels, stopPreparation, workers, tick} = await fakeClient(t);
  const stopped = assert.rejects(prepareModels(undefined,"v2"),/停止/);
  await tick(89999);
  stopPreparation();
  await stopped;
  await tick(360000);
  assert.equal(workers.length,1);
  const invalid = assert.rejects(prepareModels(undefined,"v2"),/校验失败/);
  await tick(0);
  workers[1].reply({error:"完整模型 SHA-256 校验失败"});
  await invalid;
  await tick(360000);
  assert.equal(workers.length,2);
});

test("a stalled inference is never replayed", async t => {
  const {analyzeFilm, workers, tick} = await fakeClient(t);
  const failed = assert.rejects(analyzeFilm(new Blob(["film"]),"v2"),/没有响应|超时/);
  await tick(0);
  workers[0].reply({result:true});
  await tick(0);
  await tick(90000);
  await failed;
  await tick(360000);
  assert.equal(workers.length,1);
  assert.equal(workers[0].terminated,true);
  assert.deepEqual(workers[0].requests.map(r => r.type),["prepare","analyze"]);
});

test("a detector switch retires the old preload, and stop cancels even the retry", async t => {
  const {prepareModels, workers, tick, stopPreparation} = await fakeClient(t);
  const previous = assert.rejects(prepareModels(undefined,"v2"), /切换/);
  await tick(80000);
  const messages = [];
  const next = assert.rejects(prepareModels(msg => messages.push(msg), "v3"), /停止/);
  await previous;
  assert.equal(workers[0].terminated,true);
  await tick(10000);
  assert.equal(workers[1].terminated,false);
  await tick(80000);
  assert.equal(workers[1].terminated,true);
  assert.equal(workers[2].requests[0].key, "v3");
  workers[2].reply({stage:"下载定位模型"});
  assert.match(messages.at(-1), /自动重试.*下载定位模型/);
  stopPreparation();
  await next;
  await tick(360000);
  assert.equal(workers[2].terminated,true);
  assert.equal(workers.length,3);
});

test("an early native timeout shares the preparation retry and never replays an inference", async t => {
  const {analyzeFilm, workers, tick} = await fakeClient(t);
  const messages = [];
  const result = analyzeFilm(new Blob(["16"]), "v2", text => messages.push(text));
  workers[0].reply({errorName:"TimeoutError", error:"The operation timed out."});
  await tick(0);
  assert.equal(workers[0].terminated, true);
  assert.equal(workers.length, 2);
  assert.ok(messages.some(text => text.includes("自动重试 1/1")));
  workers[1].reply({result:true});
  await tick(0);
  assert.deepEqual(workers[1].requests.map(r => r.type), ["prepare", "analyze"]);
  const rejected = assert.rejects(result, /本机推理超时/);
  workers[1].reply({errorName:"TimeoutError", error:"signal timed out"});
  await rejected;
  await tick(360000);
  assert.equal(workers.length, 2);
  assert.equal(workers[1].requests.length, 2);
});

test("message-only signal timeouts stop after the one automatic retry", async t => {
  const {prepareModels, workers, tick} = await fakeClient(t);
  const failed = assert.rejects(prepareModels(undefined,"v2"), /自动重试后模型准备超时.*手动重试/);
  workers[0].reply({error:"signal timed out"});
  await tick(0);
  workers[1].reply({error:"signal timed out"});
  await failed;
  await tick(360000);
  assert.equal(workers.length, 2);
  assert.ok(workers.every(worker => worker.terminated));
});
