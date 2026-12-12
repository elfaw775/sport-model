import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {registerHooks} from "node:module";
import test from "node:test";
import {unzipSync} from "fflate";

const slot = "fetlock-fracture";
const spec = {slot_id:slot, key:"v2", sha256:"1".repeat(64), model_id:"locator@1", threshold:.2};
const screening = {model_id:"screen@2", threshold:.3};
const body = JSON.stringify({screening});
const pin = createHash("sha256").update(body).digest("hex");

// Map build-time paths to the same code the Pages packager would copy.
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "./model-pins.js") {
      return {shortCircuit:true, url:`data:text/javascript,export const catalogHash="${pin}"`};
    }
    if (name === "./vendor/fflate.js") return next("fflate", context);
    if (name === "./static/polygon.js") return next("../static/polygon.js", context);
    return next(name, context);
  }
});
const {analyzeImages, commitAnalysis, analysisFor} = await import("../backend/pages/analysis.js");
const {editReview, exportReview} = await import("../backend/pages/review.js");
const {exportLayer} = await import("../backend/pages/layer-export.js");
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
  model:spec.model_id, threshold:spec.threshold, sha256:spec.sha256,
  screening:{model:screening.model_id, score:index===1 ? .1 : .8, threshold:screening.threshold, predicted_positive:index!==1},
  detections:index===1 ? [] : [{x1:1,y1:2,x2:12,y2:20,score:.65}]
});
const predict = (_blob, _key, progress) => output(progress.index);

test.before(async () => {
  const mock = test.mock.method(globalThis,"fetch",async () => new Response(body));
  try { await (await import("../backend/pages/detectors.js")).getCatalog(); }
  finally { mock.mock.restore(); }
});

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
    assert.deepEqual(image.analysis,{...output(i+1),slot_id:slot,detector:"v2",analyzed_at:record.analyzed_at});
  }
  assert.throws(()=>commitAnalysis(record,batch),{status:409});
});

test("a failed or unverified second result discards the whole batch", async () => {
  for (const bad of [
    ()=>{ throw new Error("offline"); },
    data=>data.sha256="bad",
    data=>data.screening.threshold=.31,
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

test("a hung model worker times out after inactivity and the next request starts fresh", async t => {
  const {prepareModels} = await import("../backend/pages/model-client.js");
  const instances = [];
  t.mock.timers.enable({apis:["setTimeout"]});
  const previous = globalThis.Worker;
  t.after(() => {
    if (previous === undefined) delete globalThis.Worker;
    else globalThis.Worker = previous;
  });
  globalThis.Worker = class {
    constructor() { instances.push(this); }
    postMessage({id}) { this.id = id; }
    terminate() { this.terminated = true; }
    reply(data) { this.onmessage({data:{id:this.id,...data}}); }
  };
  const first = prepareModels(undefined, "v2");
  t.mock.timers.tick(70000);
  instances[0].reply({stage:"已校验 33%"});
  t.mock.timers.tick(70000);
  assert.equal(instances[0].terminated, undefined);
  t.mock.timers.tick(40000);
  await assert.rejects(first,/没有响应/);
  assert.equal(instances[0].terminated,true);
  const trickle = prepareModels(undefined,"v2");
  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(70000);
    instances[1].reply({stage:"仍有少量数据"});
  }
  t.mock.timers.tick(20001);
  await assert.rejects(trickle,/5 分钟/);
  assert.equal(instances[1].terminated,true);
  const second = prepareModels(undefined,"v2");
  instances[2].reply({result:true});
  await second;
  t.mock.timers.tick(300000);
  assert.equal(instances[2].terminated,undefined);
});
