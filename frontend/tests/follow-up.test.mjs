import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";
import {indexedDB} from "fake-indexeddb";
import {catalogPins} from "./catalog-fixture.mjs";
import {candidatePoints} from "../static/viewer.js";

const slot = "fetlock-fracture";
const catalog = JSON.stringify({default:"v2", detectors:[{key:"v2",slot_id:slot,model_id:"detector"}]});
const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === "./model-pins.js") return catalogPins(catalog);
    if (name === "./vendor/fflate.js") return next("fflate",context);
    if (name === "./static/polygon.js") return next("../static/polygon.js",context);
    return next(name,context);
  }
});
globalThis.indexedDB = indexedDB;
test.after(() => { hooks.deregister(); delete globalThis.indexedDB; delete globalThis.self; });

const request = req => new Promise((resolve,reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const member = {username:"member",display_name:"复核人"};
const guest = {username:"guest",display_name:"访客",browser_guest:true};
const primary = "/api/cases/EV-000001";
const draft = {findings:"",conclusion:"",revision:0};
const box = {x1:1,y1:2,x2:40,y2:60,score:.8};
const file = new Blob(["untouched image bytes"],{type:"image/png"});

function legacy(number = 1) {
  const film = (id,detections) => ({id,blob:file,filename:id+".png",projection:"侧位",quality:"良好",
    width:40,height:60,annotations:[],measurements:[],analysis:{model:"detector",detections}});
  return {number,horse_name:"飞雪",comment:"",created_at:"2026-01-01",created_by:"member",
    has_image:true,images:[film("primary",[box]),film("1",[])],status:"analyzed",slot_id:slot,
    evidence_revision:3,annotation_revision:0,report:{...draft,author:null,updated_at:null}};
}

async function fixture({blocked = false} = {}) {
  const name = crypto.randomUUID();
  const scope = "https://sample.test/" + name + "/";
  globalThis.self = {registration:{scope}};
  const dbName = "equivision-pages-cases-v1:/" + name + "/";
  const opened = indexedDB.open(dbName,1);
  opened.onupgradeneeded = () => opened.result.createObjectStore("cases",{keyPath:"number",autoIncrement:true});
  const db = await request(opened);
  const store = db.transaction("cases","readwrite").objectStore("cases");
  await Promise.all([request(store.add(legacy())),request(store.add(legacy(2)))]);
  if (!blocked) db.close();
  const {handleCases} = await import("../pages/cases.js?fixture=" + name);
  async function send(path,method = "GET",body,user = member) {
    const req = new Request(new URL(path.slice(1),scope),{method,body:JSON.stringify(body)});
    const response = await handleCases(req,path,user);
    if (response.status === 204) return;
    return /application\/json/.test(response.headers.get("Content-Type")) ? response.json() : response.text();
  }
  return {db,dbName,send};
}

test("Pages upgrades v1 without rewriting original visits, scopes identities and links a legacy follow-up once", async () => {
  const {dbName,send} = await fixture();
  assert.deepEqual(await send("/api/horses"),[]);
  const upgraded = await request(indexedDB.open(dbName));
  assert.equal(upgraded.version,2);
  const store = upgraded.transaction("cases").objectStore("cases");
  assert.equal(store.index("horse_id").keyPath,"horse_id");
  const raw = await request(store.get(1));
  assert.equal(Object.hasOwn(raw,"horse_id"),false);
  assert.equal(Object.hasOwn(raw,"visit_revision"),false);
  assert.equal(await raw.images[0].blob.text(),"untouched image bytes");
  upgraded.close();
  const old = await send(primary);
  assert.equal(old.visit_revision,0);
  assert.equal(old.horse_id,null);
  const create = fields => send("/api/visits","POST",{horse_name:"飞雪",...fields});
  const [a,b] = await Promise.all([create({follow_up_of:old.id}),create({follow_up_of:old.id})]);
  assert.equal(a.horse_id,b.horse_id);
  assert.equal(a.horse_code,"H-" + a.horse_id.replaceAll("-","").slice(0,6).toUpperCase());
  const bound = await send(primary);
  assert.equal(bound.horse_history.length,2);
  assert.equal(bound.visit_revision,1);
  assert.equal((await send("/api/cases/EV-000002")).horse_id,null);
  const other = await create({});
  assert.notEqual(a.horse_id,other.horse_id);
  assert.equal((await send("/api/horses?q="+a.horse_code.toLowerCase()))[0].visit_count,3);
  assert.equal((await send("/api/horses?q=飞雪")).length,2);
  assert.deepEqual(await send("/api/horses","GET",undefined,guest),[]);
  const guestVisit = fields => send("/api/visits","POST",{horse_name:"飞雪",...fields},guest);
  await assert.rejects(guestVisit({horse_id:a.horse_id}),{status:404});
  await assert.rejects(guestVisit({follow_up_of:old.id}),{status:404});
  assert.equal((await guestVisit({})).id,"GV-000001");
  assert.equal((await send("/api/horses")).length,2);
  await assert.rejects(create({horse_id:a.horse_id,follow_up_of:b.id}),{status:422});
  await assert.rejects(send(primary,"PATCH",{visit_revision:0,comment:"旧页面"}),{status:409});
  assert.equal((await send(primary,"PATCH",{comment:"旧协议"})).visit_revision,2);
  const moved = await send(primary,"PATCH",{visit_revision:2,horse_id:""});
  assert.equal(moved.horse_history.length,0);
  assert.notEqual(moved.horse_id,a.horse_id);
  await send(primary,"PATCH",{horse_id:other.horse_id});
  assert.equal((await send("/api/horses")).length,2);
  await send("/api/cases/"+a.id,"DELETE");
  await send("/api/cases/"+b.id,"DELETE");
  assert.equal((await send("/api/horses")).length,1);
  assert.equal(await send(primary + "/images/primary"),"untouched image bytes");
});

test("Pages reports a blocked upgrade, then reopens when the v1 connection closes", async () => {
  const {db,send} = await fixture({blocked:true});
  await assert.rejects(send("/api/horses"),{status:409,message:/其他工作台标签页/});
  db.close();
  assert.equal((await send(primary)).horse_id,null);
});

test("Pages keeps unsigned decisions out of history and freezes signed identity and verdict", async () => {
  const {send} = await fixture();
  const edit = values => send(primary+"/report","PUT",{...draft,...values});
  const sign = values => send(primary+"/review","POST",{...draft,...values});
  const detail = () => send(primary+"?include_signed_evidence=true");
  const prior = await detail();
  await assert.rejects(edit({verdict:"other"}),{status:422});
  await assert.rejects(edit({verdict:"toString"}),{status:422});
  assert.equal((await edit({verdict:"uncertain"})).report.revision,1);
  assert.equal((await edit({revision:1,findings:"文字"})).report.verdict,"uncertain");
  const cleared = (await send(primary+"/report","PUT",{revision:2,verdict:null})).report;
  assert.equal(cleared.findings,"文字");
  assert.equal("verdict" in cleared,false);
  assert.equal((await edit({revision:3,verdict:"no_fracture"})).report.revision,4);
  const next = await send("/api/visits","POST",{horse_name:"飞雪",follow_up_of:prior.id});
  assert.equal(next.horse_history[0].verdict,null);
  assert.equal((await send("/api/horses"))[0].last_verdict,null);
  await assert.rejects(sign({revision:3}),{status:409});
  await assert.rejects(sign({revision:4,review_context:prior.review_context}),{status:409});
  const fresh = await detail();
  const signed = await sign({revision:4,review_context:fresh.review_context});
  assert.equal(signed.empty_review_confirmed,false);
  assert.equal(signed.report.verdict,"no_fracture");
  const frozen = (await detail()).signed_evidence;
  assert.equal(frozen.horse_id,next.horse_id);
  assert.equal(frozen.horse_code,next.horse_code);
  assert.equal("horse_history" in frozen,false);
  assert.equal((await send("/api/horses"))[0].last_verdict,"no_fracture");
  assert.equal((await send("/api/cases/"+next.id)).horse_history[0].verdict,"no_fracture");
  await send(primary,"PATCH",{horse_id:"",horse_name:"后改"});
  assert.deepEqual((await detail()).signed_evidence,frozen);
  assert.match(await send(primary+"/report/download"),/未见骨折/);
  await assert.rejects(edit({verdict:"fracture_seen"}),{status:409});
});

test("Only a fully blank decision and text need an explicit empty signature", async () => {
  const {send} = await fixture();
  await send(primary+"/report","PUT",{...draft,verdict:"fracture_seen"});
  const blank = {...draft,revision:1,verdict:null};
  await assert.rejects(send(primary+"/review","POST",blank),{status:422});
  const result = await send(primary+"/review","POST",{...blank,empty_review_confirmed:true});
  assert.equal(result.empty_review_confirmed,true);
  assert.equal("verdict" in result.report,false);
});

test("The active film owns AI provenance through retries, renames and signature", async () => {
  const {send} = await fixture();
  const url = primary + "/images/primary/annotations/" + crypto.randomUUID();
  const put = payload => send(url,"PUT",payload);
  const assist = {candidate_index:1,model:"detector"};
  const body = {revision:0,kind:"rectangle",label:"人工复核",points:candidatePoints(legacy().images[0],box)};
  const payload = {...body,ai_assist:assist};
  for (const invalid of [null,{...assist,model:"other"},{...assist,candidate_index:2},{...assist,candidate_index:0}]) {
    await assert.rejects(put({...body,ai_assist:invalid}),{status:422});
  }
  await assert.rejects(send(url.replace("/primary/","/1/"),"PUT",payload),{status:422});
  const created = await put(payload);
  assert.deepEqual(await put(payload),created);
  await assert.rejects(put(body),{status:409});
  const rename = {...body,label:"已核对",revision:1};
  for (const invalid of [assist,null]) await assert.rejects(put({...rename,ai_assist:invalid}),{status:422});
  const renamed = await put(rename);
  assert.deepEqual(await put(rename),renamed);
  assert.equal(renamed.annotation_revision,2);
  assert.deepEqual(renamed.images[0].annotations[0].ai_assist,assist);
  assert.equal(renamed.images[0].annotations[0].source,"manual");
  await assert.rejects(send(primary+"/review","POST",{...draft,verdict:"fracture_seen"}),{status:409});
  await send(primary+"/review","POST",{revision:0,verdict:"fracture_seen",annotation_revision:2});
  assert.match(await send(primary+"/report/download"),/见骨折.*已核对.*AI 辅助起稿 · 候选 01/);
  await assert.rejects(send(url+"?revision=2","DELETE"),{status:409});
});

test("Candidate drafts clip original-image edges and reject missing, inverted or degenerate coordinates", () => {
  const image = {width:40,height:60};
  assert.deepEqual(candidatePoints(image,{...box,x1:-1,y1:-3}),[{x:0,y:0},{x:39.999,y:59.999}]);
  for (const invalid of [null,{}, {...box,x1:40}, {...box,x2:0}, {...box,y2:NaN}, {...box,y2:2}]) {
    assert.equal(candidatePoints(image,invalid),null);
  }
});
