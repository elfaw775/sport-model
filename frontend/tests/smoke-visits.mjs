import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import {assertNoCatalogRequests, checkColdStart, checkExperimental, checkLayout, checkRelease} from "./check-pages-models.mjs";
import { checkCaseViewer } from "./check-case-viewer.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const qaRoot = path.join(root, "work", "qa");
await mkdir(qaRoot, { recursive: true });
async function startTestService() {
  const db = await mkdtemp(path.join(qaRoot, "visit-smoke-"));
  const reserve = net.createServer();
  await new Promise(resolve => reserve.listen(0, "127.0.0.1", resolve));
  const port = reserve.address().port;
  await new Promise(resolve => reserve.close(resolve));
  const url = "http://127.0.0.1:" + port + "/";
  const env = {...process.env, SPORT_MODEL_DATA_DIR:db, SPORT_MODEL_SECURE_COOKIE:"0"};
  for (const key of ["SPORT_MODEL_USERNAME", "SPORT_MODEL_PASSWORD", "SPORT_MODEL_DISPLAY_NAME", "SPORT_MODEL_TEAM_DIR", "SPORT_MODEL_ENABLE_V3"]) delete env[key];
  const service = spawn(process.env.PYTHON || path.join(root, ".venv/bin/python"),
    ["-m", "uvicorn", "backend.app:app", "--host", "127.0.0.1", "--port", String(port)], {cwd:root, stdio:"inherit", env});
  const closed = new Promise(resolve => { service.once("close", resolve); service.once("error", resolve); });
  for (let attempt = 0; attempt < 50; attempt++) {
    if (service.exitCode !== null) throw new Error("test service exited");
    if (await fetch(url).then(response => response.ok).catch(() => false)) break;
    await delay(150);
  }
  return {url, async close() { service.kill(); await closed; await rm(db, {recursive:true, force:true}); }};
}

async function checkLoginHorse(page) {
  const cover = 'winter-paddock[variant="cover"]';
  await page.waitForFunction(selector => {
    const layer = document.querySelector(selector)?.shadowRoot?.querySelector("canvas[data-horse]");
    return layer?.width > 0 && layer.height > 0;
  }, {}, cover);
  const snapshot = () => page.$eval(cover, el => {
    const canvas = document.createElement("canvas");
    canvas.width = 96;
    canvas.height = 72;
    const ctx = canvas.getContext("2d");
    ctx.drawImage(el.shadowRoot.querySelector("canvas[data-horse]"), 0, 0, 96, 72);
    return ctx.getImageData(0, 0, 96, 72).data.some(value => value !== 0) && canvas.toDataURL();
  });
  const motion = async expected => {
    const first = await snapshot();
    assert.ok(first, "The foreground of the login cover should be painted");
    await delay(210);
    assert.equal((await snapshot()) !== first, expected, "Unexpected cover animation state");
  };
  const pressed = () => page.$eval("#snow-toggle", el => el.getAttribute("aria-pressed"));
  assert.equal(await pressed(), "true");
  await page.click(".jump-trigger");
  await motion(true);
  await page.click("#snow-toggle");
  assert.equal(await pressed(), "false");
  await motion(false);
  await page.click("#snow-toggle");
  await motion(true);
  try {
    await page.emulateMediaFeatures([{name:"prefers-reduced-motion", value:"reduce"}]);
    await page.waitForSelector(".jump-trigger", {hidden:true});
    await motion(false);
  } finally {
    await page.emulateMediaFeatures([]);
  }
  await page.waitForSelector(".jump-trigger", {visible:true});
  await motion(true);
}

async function checkPagesRecovery(page, base, guestMode) {
  const state = {attempts:0, completed:0, failureSeen:false};
  const errors = [];
  page.on("pageerror", error=>errors.push(error.message));
  await page.exposeFunction("__recordInference", event => {
    if (event === "request") state.attempts++;
    else if (event === "completed") state.completed++;
    else if (event === "failure") state.failureSeen = true;
  });
  // Fail exactly the second film at the worker transport; all other model
  // requests (including preparation) still execute the packaged ONNX worker.
  await page.evaluateOnNewDocument(() => {
    const post = Worker.prototype.postMessage;
    let count = 0;
    Worker.prototype.postMessage = function(message,...rest) {
      if (message?.type === "analyze") {
        window.__recordInference("request");
        if (window.__pauseNextAnalysis) {
          window.__pauseNextAnalysis = false;
          window.__releaseAnalysis = () => post.call(this,message,...rest);
          return;
        }
        if (++count === 2 && !sessionStorage.getItem("qa-second-film-failed")) {
          sessionStorage.setItem("qa-second-film-failed","true");
          window.__recordInference("failure");
          queueMicrotask(() => this.dispatchEvent(new MessageEvent("message", {
            data:{id:message.id,error:"QA: deliberate second-film interruption"}
          })));
          return;
        }
        this.addEventListener("message", function completed({data}) {
          if (data?.id !== message.id || data.stage) return;
          if (data.result) window.__recordInference("completed");
          this.removeEventListener("message",completed);
        });
      }
      return post.call(this,message,...rest);
    };
  });
  const visible = (selector, timeout = 15000) => page.waitForSelector(selector,{visible:true,timeout});
  const click = async selector => {await visible(selector);await page.click(selector);};
  const status = (selector, phrase) => page.waitForFunction((s,t)=>document.querySelector(s)?.textContent.includes(t),{timeout:150000},selector,phrase);
  const mutate = (route,method="GET",payload) => page.evaluate(async (r,m,p)=>{
    const reply=await fetch(r,{method:m,headers:p?{"Content-Type":"application/json"}:undefined,body:p?JSON.stringify(p):undefined});
    const html=reply.headers.get("content-type")?.includes("html");
    return {status:reply.status,data:html?await reply.text():await reply.json().catch(()=>null)};
  },route,method,payload);
  const demoLogin = async () => {
    await visible('[name="username"]');
    await page.select('[name="username"]',"wangyiyi");
    await page.type('[name="password"]',"wangyiyisportsHorse");
    await click('#login-form button[type="submit"]');
    await visible("#visit-form");
  };
  const syntheticImage = (selector, name) => page.$eval(selector,async (input,filename)=>{
    const canvas=document.createElement("canvas");
    canvas.width=128; canvas.height=128;
    const context=canvas.getContext("2d");
    context.fillStyle="#222";context.fillRect(0,0,128,128);
    context.fillStyle="#aaa";context.fillRect(19,23,60,94);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,"image/png"));
    const data=new DataTransfer();
    data.items.add(new File([blob],filename,{type:"image/png"}));
    input.files=data.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
  },name);
  const primaryName = guestMode ? "qa-synthetic-primary.png" : "16-侧位.jpg";
  const sampleCase = async label => {
    if (guestMode) await syntheticImage('#visit-form input[type="file"]',primaryName);
    else await click('[data-sample="16-侧位.jpg"]');
    await visible("#image-preview");
    await page.locator('#visit-form [name="horse_name"]').fill(label);
    await page.select('#visit-form [name="projection"]',"侧位");
    if (!await page.$eval('#visit-form [name="quality_confirmed"]',e=>e.checked)) await click('#visit-form [name="quality_confirmed"]');
    await click('#visit-form button[type="submit"]');
    await visible("#analyze-form");
    return page.evaluate(()=>"./api/cases/"+location.hash.split("/").at(-1));
  };
  const unreachable = async r => {
    for (const suffix of ["","/images/primary","/report/download"]) {
      assert.equal((await mutate(r+suffix)).status,404,r+suffix);
    }
    assert.equal((await mutate(r,"PATCH",{comment:"should be rejected"})).status,404);
  };
  await page.goto(base);
  let memberCase;
  if (guestMode) {
    // Populate the other workspace before entering as guest, then return via the signed example.
    await visible("#login-form");
    assert.equal((await mutate("./api/me")).status,401);
    await demoLogin();
    memberCase = await sampleCase("成员区隔离检查");
    assert.match(memberCase,/EV-000001$/);
    await click("#logout");
    await page.goto(new URL("./static/examples.html#18",base).href);
    await click('.example-actions a[href="../#new"]');
    await visible("#demo-entry-form");
    assert.equal(new URL(page.url()).hash,"#new");
    assert.equal((await mutate("./api/me")).status,401,"Opening a sample cannot implicitly sign in");
    await status("#demo-entry-form","不用于诊断");
    await click('#demo-entry-form button[type="submit"]');
    await visible("#visit-form");
    assert.equal(new URL(page.url()).hash,"#new");
    assert.equal((await mutate("./api/me")).data.browser_guest,true);
    assert.deepEqual((await mutate("./api/cases")).data,[]);
    await unreachable(memberCase);
  } else await demoLogin();
  const route = await sampleCase("发布验收：第二张影像失败后恢复");
  if (guestMode) assert.match(route,/GV-000001$/);
  await click("#viewer-upload");
  await syntheticImage('#attach-form input[type="file"]',"qa-synthetic.png");
  await page.select('#attach-form [name="projection"]',"正位");
  if (!await page.$eval('#attach-form [name="quality_confirmed"]',e=>e.checked)) await click('#attach-form [name="quality_confirmed"]');
  await click('#attach-form button[type="submit"]');
  await page.waitForFunction(async r=>(await (await fetch(r)).json()).images.length===2,{},route);
  await visible('#analyze-form button[type="submit"]');
  await click('#analyze-form button[type="submit"]');
  await status("#analysis-state","可重试");
  assert.deepEqual(state,{attempts:2,completed:1,failureSeen:true});
  const failed = (await mutate(route)).data;
  assert.equal(failed.status,"uploaded");
  assert.ok(failed.images.every(image=>!image.analysis),"No successful first film may leak out");
  assert.equal(await page.$("#open-report,#confirm-report,#archive-visit,#download-report"),null);
  for(const [tail,method,body] of [["/review","POST",{findings:"未完成",conclusion:"",revision:0}],["/archive","POST"],["/report/download","GET"]]){
    assert.equal((await mutate(route+tail,method,body)).status,409,tail);
  }
  await click("#open-early-draft");
  await status("#record-dialog","未取得 AI 结果不代表阴性");
  const findings = "第二张未完成时记录人工所见；不作为 AI 结果。";
  await page.locator('#early-draft-form [name="findings"]').fill(findings);
  await click('#early-draft-form button[type="submit"]');
  await status("#early-draft-form","草稿已保存");
  await click("#close-early-draft");
  await page.reload();
  await click("#open-early-draft");
  assert.equal(await page.$eval('#early-draft-form [name="findings"]',el=>el.value),findings);
  await click("#close-early-draft");
  await click('#analyze-form button[type="submit"]');
  await status("#analysis-state","分析完成 2/2");
  assert.deepEqual(state,{attempts:4,completed:3,failureSeen:true},"Retry must run both films");
  const analyzed=(await mutate(route)).data;
  assert.equal(analyzed.status,"analyzed");
  assert.ok(analyzed.images.every(image=>image.analysis?.source==="browser-live" && /^[a-f0-9]{64}$/.test(image.analysis.sha256)));
  assert.equal((await mutate(route+"/report/download")).status,409);
  await click("#open-report");
  await visible("#confirm-report");
  assert.equal(await page.$eval('#report-form [name="findings"]',el=>el.value),findings);
  await click("#confirm-report");
  await visible("#download-report");
  const report=await mutate(route+"/report/download");
  assert.equal(report.status,200);
  assert.ok(report.data.includes(primaryName) && report.data.includes("qa-synthetic.png") && report.data.includes(findings));
  const signed=(await mutate(route+"?include_signed_evidence=true")).data;
  assert.equal(signed.status,"reviewed");
  assert.equal(signed.signed_evidence.images.length,2);
  await click("#archive-visit");
  await page.waitForFunction(async r=>Boolean((await (await fetch(r)).json()).archived_at),{},route);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),page.viewport().width);
  if (guestMode) {
    assert.match(report.data,/本机演示访客（非临床）/);
    // The guest's existing ONNX request may finish after switching accounts, but must not commit.
    await page.goto(new URL("./#new",base).href);
    await visible("#visit-form");
    const pending = await sampleCase("切换工作区期间分析");
    await page.evaluate(()=>{window.__pauseNextAnalysis=true;});
    const inFlight = mutate(pending+"/analyze","POST");
    await page.waitForFunction(()=>Boolean(window.__releaseAnalysis));
    await click("#logout");
    await demoLogin();
    await unreachable(route);
    assert.equal((await mutate("./api/cases")).data.length,1);
    await page.evaluate(()=>window.__releaseAnalysis());
    const stale = await inFlight;
    assert.equal(stale.status,409);
    assert.match(stale.data.detail,/工作区已切换/);
    const wrongWorkspace = await page.evaluate(async ()=>{
      const response=await fetch("./api/visits",{method:"POST",headers:{"Content-Type":"application/json","X-Equivision-Workspace":"local-guest"},body:JSON.stringify({horse_name:"不应进入成员区"})});
      return response.status;
    });
    assert.equal(wrongWorkspace,409);
    assert.equal((await mutate(memberCase)).data.horse_name,"成员区隔离检查");
    await click("#logout");
    await click('#demo-entry-form button[type="submit"]');
    await visible("#visit-form");
    assert.equal((await mutate(pending)).data.status,"uploaded");
    assert.equal((await mutate(route+"/report/download")).status,200);
    await unreachable(memberCase);
    console.log(`Guest isolation, explicit entry and stale analysis checked at ${page.viewport().width}px.`);
  }
  assert.deepEqual(errors,[]);
  console.log(`Pages recovery passed: ${page.viewport().width}px, browser ONNX for 3 films, 1 intentional failure; draft, retry, signed export and archive verified.`);
}

const pagesURL = process.env.PAGES_SMOKE_URL;
const guestMode = process.env.PAGES_GUEST_DEMO === "1";
const recoveryOnly = guestMode || process.env.PAGES_RECOVERY_ONLY === "1";
if (recoveryOnly && !pagesURL) throw new Error("Set PAGES_SMOKE_URL to the packaged workbench URL");
// Allow for a cold public download of both models before running the visit flow.
const modelTimeout = pagesURL ? 600000 : 60000;
const service = pagesURL ? null : await startTestService();
const base = pagesURL || service.url;
let browser;
try {
  browser = await puppeteer.launch({executablePath: process.env.CHROME_BIN ||
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true,
    protocolTimeout: modelTimeout + 60000, defaultViewport: {width: 1440,height: 960}});
  if (recoveryOnly) {
    for (const [width,height] of [[1440,960],[390,844]]) {
      const context = await browser.createBrowserContext();
      try {
        const recoveryPage = await context.newPage();
        await recoveryPage.setViewport({width,height});
        await checkPagesRecovery(recoveryPage, base, guestMode);
      } finally {await context.close();}
    }
    if (guestMode && process.env.PRIVATE_GUEST_SMOKE_URL) {
      const context = await browser.createBrowserContext();
      try {
        const page = await context.newPage();
        for (const [width,height] of [[1440,960],[390,844]]) {
          await page.setViewport({width,height});
          await page.goto(process.env.PRIVATE_GUEST_SMOKE_URL);
          await page.waitForSelector("#login-form",{visible:true});
          assert.equal(await page.$("#demo-entry-form"),null);
          const [cases,attempt,routeExists] = await page.evaluate(async ()=>[
            (await fetch("./api/cases")).status,
            (await fetch("./api/demo-entry",{method:"POST"})).status,
            Object.hasOwn((await (await fetch("./openapi.json")).json()).paths,"/api/demo-entry")
          ]);
          assert.equal(cases,401);
          assert.ok(attempt === 404 || attempt === 405);
          assert.equal(routeExists,false);
        }
        console.log("Private FastAPI requires sign-in and has no guest entry or endpoint at both viewports.");
      } finally {await context.close();}
    }
  } else {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.setDefaultTimeout(9000);
  const visible = selector => page.waitForSelector(selector, {visible:true});
  const click = async selector => { await visible(selector); await page.click(selector); };
  const waitForModel = async (phase) => {
    const started = Date.now();
    const elapsed = () => `${((Date.now() - started) / 1000).toFixed(1)}s`;
    let attempt = 1, deadline = started + modelTimeout, lastStatus = "";
    while (Date.now() < deadline) {
      const state = await page.evaluate(phase => {
        if (phase === "prepare") {
          const button = document.querySelector("#prepare-models");
          return {ready:button?.textContent === "模型已就绪", status:button?.nextElementSibling?.textContent,
            retry:button?.textContent === "重试准备模型" && !button.disabled};
        }
        const error = document.querySelector("#analyze-form .error:not([hidden])")?.textContent;
        return {ready:Boolean(document.querySelector("#open-report")?.getClientRects().length),
          status:error || document.querySelector("#analysis-lead")?.textContent || document.querySelector("#analysis-state")?.textContent,
          retry:Boolean(error && document.querySelector('#analyze-form button[type="submit"]:enabled'))};
      }, phase);
      const status = state.status || "等待模型状态";
      if (status !== lastStatus || state.retry) {
        console.log(`[model ${phase} #${attempt} +${elapsed()}] ${status}`);
        if (pagesURL && status !== lastStatus) deadline = Date.now() + modelTimeout;
        lastStatus = status;
      }
      if (state.ready) return;
      if (state.retry) {
        if (!pagesURL || attempt >= 2) throw new Error(`Model ${phase} failed after ${elapsed()}: ${status}`);
        console.warn(`[model ${phase} +${elapsed()}] Retrying once through the workbench.`);
        await click(phase === "prepare" ? "#prepare-models" : '#analyze-form button[type="submit"]');
        attempt++;
        deadline = Date.now() + modelTimeout;
        lastStatus = "";
      }
      await delay(500);
    }
    throw new Error(`Model ${phase} #${attempt} timed out after ${elapsed()}: ${lastStatus}`);
  };
  const waitForAnalysis = () => waitForModel("analyze");
  const findText = text => page.waitForFunction(value => document.body.innerText.includes(value), {}, text);
  const formSubmit = selector => click(selector + ' button[type="submit"]');
  const records = () => page.evaluate(async () => (await fetch("./api/cases")).json());
  const detail = id => page.evaluate(async key => (await fetch("./api/cases/" + key)).json(), id);
  const checkScreening = async (record, selector) => {
    const screening = record.screening;
    assert.match(screening.model, /^DINOv2-Small-refit84@/);
    assert.ok(Number.isFinite(screening.score) && Number.isFinite(screening.threshold));
    assert.equal(screening.predicted_positive, screening.score >= screening.threshold);
    const title = await page.$eval(selector + " .reading-title", element => element.innerText);
    const boxes = record.detections.length;
    assert.equal(title, (screening.predicted_positive ? "整片提示可疑" : "整片未触发提示") + "，" +
      (boxes ? `定位到 ${boxes} 处候选区域` : "未定位到候选区域"));
    assert.equal(await page.$eval(selector + " details", node => node.open), false);
    await click(selector + " summary");
    const evidence = await page.$eval(selector + " details", element => element.innerText);
    for (const value of [screening.score.toPrecision(5), screening.threshold.toPrecision(5), screening.model, record.model]) {
      assert.ok(evidence.includes(value));
    }
    await click(selector + " summary");
  };
  const checkReviewButton = async (count) => {
    await click("#go-to-primary");
    const view = await page.$eval(".film-stage.active-pane", el => {
      const bounds = el.getBoundingClientRect();
      return {id:el.dataset.imageId, focused:el === document.activeElement,
        inView:bounds.top < innerHeight && bounds.bottom > 0, boxes:el.querySelectorAll(".detection-boxes rect").length,
        labels:[...el.querySelectorAll(".box-label")].map(item=>item.innerText),
        original:document.querySelector("#viewer-original").getAttribute("aria-pressed")};
    });
    assert.deepEqual(view, {id:"primary", focused:true, inView:true, boxes:count,
      labels:Array.from({length:count}, (_,i)=>"AI 候选 " + String(i+1).padStart(2,"0")), original:String(!count)});
  };
  const checkBoxLabels = async () => {
    const errors = await page.$eval('.film-stage[data-image-id="primary"]', stage => {
      const labels = [...stage.querySelectorAll(".box-label")];
      return [...stage.querySelectorAll(".detection-boxes rect")].map((box,i) => {
        const region = box.getBoundingClientRect(), label = labels[i].getBoundingClientRect();
        return Math.max(Math.abs(label.left - region.left),Math.abs(label.bottom - region.top));
      });
    });
    assert.ok(errors.length && errors.every(delta => delta < 2), "Candidate numbers must line up with their own boxes");
  };
  const home = async () => {
    await click("#nav-archive");
    await visible("#case-search");
  };
  const fixture = name => path.join(root, "training/data/sporthorse_v2/images/test", name);
  const screenshot = name => page.screenshot({path: path.join(qaRoot, name + ".png")});
  const waitForArchive = id => page.waitForFunction(async key =>
    Boolean((await (await fetch("./api/cases/" + key)).json()).archived_at), {}, id);
  const openReport = async () => {
    await waitForAnalysis();
    await click("#open-report");
    await visible("#report-form");
  };
  const writeReport = async (findings, conclusion) => {
    await page.locator('#report-form [name="findings"]').fill(findings);
    await page.locator('#report-form [name="conclusion"]').fill(conclusion);
  };

  let experimentalFiles;
  await page.goto(base);
  await visible("#login-form");
  assert.equal(await page.$("#sample-reel, .sample-choice"), null);
  assert.equal(await page.evaluate(() => performance.getEntriesByType("resource")
    .some(entry => entry.name.includes("/api/demo-images/"))), false, "No sample downloads before login");
  await checkLoginHorse(page);
  if (pagesURL) {
    assert.ok(await page.$('meta[name="workbench-version"]'), "Expected a Pages workbench with browser-local storage");
    await checkLayout(page,"login",qaRoot);
    const version = await page.$eval('meta[name="workbench-version"]', el => el.content);
    assert.equal(await page.evaluate(() => navigator.serviceWorker.controller?.scriptURL),
      new URL("service-worker.js?v=" + version, base).href);
    const resources = await page.evaluate(() => performance.getEntriesByType("resource").map(r => r.name));
    assertNoCatalogRequests(resources);
    for (const path of ["boot.js", "static/styles.css", "static/app.js", "static/winter.js",
                        "static/winter-ride.js", "static/winter-horse.js", "static/winter-gait.js", "static/winter-keys.js",
                        "static/study.css", "static/study-results.js", "static/model-picker.js",
                        "detectors.js", "model-pins.js"]) {
      assert.ok(resources.includes(new URL(path + "?v=" + version, base).href), path);
    }
  }
  const branches = await page.evaluate(async () => {
    const {readingGuide} = await import("./static/reading-guide.js");
    const fixture = document.createElement("section");
    const outputs = [];
    for (const flag of [true,false,null]) {
      for (const count of [1,0]) {
        const screening = flag === null ? null : {predicted_positive:flag, score:flag ? .8 : .1, threshold:.5, model:"screen-test"};
        fixture.innerHTML = readingGuide({screening,model:"local-test",detections:count ? [{score:.7}] : []},String);
        outputs.push([fixture.querySelector("h3").textContent, fixture.querySelector(".reading-next").textContent,
          fixture.querySelector("dd").textContent.includes("本次历史分析未记录整片筛查")]);
      }
    }
    return outputs;
  });
  const expectedBranches = [
    ["整片提示可疑，定位到 1 处候选区域", /先核对主图上编号的 AI 候选框/, false],
    ["整片提示可疑，未定位到候选区域", /具体位置需要人工查找/, false],
    ["整片未触发提示，定位到 1 处候选区域", /定位模型单独给出了提示/, false],
    ["整片未触发提示，未定位到候选区域", /常规复核整张主图/, false],
    ["历史记录：定位到 1 处候选区域", /本次仅保存了定位结果/, true],
    ["历史记录：未定位到候选区域", /请查看整张原片/, true],
  ];
  branches.forEach(([title,next,historical],i) => {
    assert.equal(title,expectedBranches[i][0]);assert.match(next,expectedBranches[i][1]);assert.equal(historical,expectedBranches[i][2]);
  });
  const loginMember = async username => {
    await visible("select[name=username]");
    await page.select("[name=username]", username);
    await page.type("[name=password]", username + "sportsHorse");
    await formSubmit("#login-form");
    await visible("#visit-form");
    assert.equal(await page.$(".jump-trigger"), null);
    assert.equal(new URL(page.url()).hash, "#new");
  };
  const uploadPrimary = async (name, filename, sample = false) => {
    const form = "#visit-form";
    if (sample) {
      await click(`[data-sample="${filename}"]`);
    } else {
      const picker = await page.waitForSelector(form + ' [name="image"]');
      await picker.uploadFile(fixture(filename));
    }
    await visible("#image-preview");
    const expectedCTA = sample ? "用此样片新建检查" : "上传影像";
    assert.equal(await page.$eval(form + ' [type="submit"]', button => button.innerText.trim()), expectedCTA);
    if (!sample) assert.equal(await page.$eval("#draw-sample", button => button.disabled), true);
    await page.locator(form + ' [name="horse_name"]').fill(name);
    await page.select(form + ' [name="projection"]', filename.includes("侧位") ? "侧位" : "正位");
    const quality = form + ' [name="quality_confirmed"]';
    if (!await page.$eval(quality, el => el.checked)) await click(quality);
    await formSubmit(form);
    await visible("#analyze-form");
    assert.equal(await page.$("#archive-visit"), null);
    return (await records()).find(record => record.horse_name === name).id;
  };
  await loginMember("wangyiyi");
  await visible("#sample-reel");
  assert.equal(await page.$("#sample-toggle"), null);
  assert.equal(await page.$$eval("#sample-reel img", async images => {
    await Promise.all(images.map(image => image.decode()));
    return images.filter(image => image.naturalWidth && image.getClientRects().length).length;
  }), 4, "All four samples should load without a click");
  assert.equal(await page.$("#sample-reel [aria-pressed=true]"), null);
  assert.equal(await page.$eval("#image-file", input => input.files.length), 0);
  await page.waitForFunction(() => document.querySelector(".image-drop winter-paddock")?.shadowRoot
    ?.querySelectorAll(".fall").length === 3);
  if (!await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)) {
    const motion = () => page.$eval(".image-drop winter-paddock", e => e.hasAttribute("still"));
    const initial = await motion();
    await click("#snow-toggle");
    assert.equal(await motion(), !initial);
    await click("#snow-toggle");
    assert.equal(await motion(), initial);
  }
  assert.equal(await page.$eval("#anatomical-site option[value='腕关节']", e => e.disabled), true);
  if (pagesURL) {
    assert.equal(await page.evaluate(async () => {
      const version = document.querySelector('meta[name="workbench-version"]').content;
      const {detectorForSlot} = await import("./detectors.js?v=" + version);
      return Promise.all(["carpus-osteophyte", "unknown"].map(id =>
        detectorForSlot(id).then(() => false, () => true))).then(results => results.every(Boolean));
    }), true);
  }
  const picker = await page.waitForSelector("#image-file");
  await picker.uploadFile(fixture("16-侧位.jpg"), fixture("23-LF-正位.jpg"));
  await visible("#image-preview");
  const viewValues = () => page.$$eval("#visit-form .view-row select", fields => fields.map(e => e.value));
  assert.equal(await page.$eval(".image-drop winter-paddock", e => e.getClientRects().length), 0);
  await page.select('#visit-form [name="projection_1"]', "正位+斜位");
  await page.waitForFunction(() => !document.querySelector("#visit-form .view-list").textContent.includes("正在本机"));
  await page.select('#visit-form [name="projection"]', "侧位");
  assert.deepEqual(await viewValues(), ["侧位", "正位+斜位"]);
  await visible("#sample-reel");
  await click("#clear-image");
  assert.deepEqual(await viewValues(), [""]);
  await visible(".image-drop winter-paddock");
  if (!pagesURL) assert.equal(await page.$("#detector-key"), null);
  if (pagesURL) {
    await click("#prepare-models");
    await waitForModel("prepare");
    experimentalFiles = await checkColdStart(page);
    await checkLayout(page,"new",qaRoot);
    assert.deepEqual(await records(), []);
  }
  assert.deepEqual(await page.$$eval("#navigation nav a", links => links.map(link => link.textContent.trim())),
    ["新建检查","待分析","人工复核","病例归档","历史记录"]);
  await screenshot("clinical-new");
  await page.setViewport({width:390,height:844});
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await screenshot("clinical-new-mobile");
  await page.setViewport({width:1440,height:960});

  await formSubmit("#visit-form");
  assert.deepEqual(await records(), []);
  await click("#manual-visit");
  await visible("#manual-form");
  await page.type('#manual-form [name="horse_name"]', "归档用马");
  await page.type('#manual-form [name="comment"]', "初诊备注");
  await formSubmit("#manual-form");
  await visible("#edit-visit");
  const first = (await records())[0].id;
  await click("#edit-visit"); await visible('#edit-form [name="comment"]');
  await page.locator('#edit-form [name="comment"]').fill("复查备注");
  await formSubmit("#edit-form"); await findText("复查备注");
  await click("#archive-visit"); await waitForArchive(first);
  await click("#nav-work"); await visible("#visit-form");
  const second = await uploadPrimary("阅片用马", "16-侧位.jpg");
  const attach = async file => {
    await click("#viewer-upload");
    await visible("#attach-form");
    const uploader = await page.waitForSelector('#attach-form input[type="file"]');
    await uploader.uploadFile(path.join(root, "training/data/sporthorse_v2/images/test", file));
    await page.select('#attach-form [name="projection"]', file.includes("侧位") ? "侧位" : "正位");
    const check = '#attach-form [name="quality_confirmed"]';
    if (!await page.$eval(check, el => el.checked)) await click(check);
    await formSubmit("#attach-form");
    await findText(file);
    await page.waitForFunction(async (id, name) =>
      (await (await fetch("./api/cases/" + id)).json()).images.some(image => image.filename === name), {}, second, file);
  };

  await click("#logout"); await loginMember("zhushijia");
  assert.equal(await page.$eval("#display-name", el => el.textContent), "朱诗嘉");
  await home();
  assert.deepEqual((await records()).map(record => record.id).sort(), [first, second].sort());
  await click("#nav-analysis");
  await click(`#queue-list a[href="#case/${second}"]`);
  await findText("16-侧位.jpg");
  const sharedRecord = (await records()).find(record => record.id === second);
  const primaryImage = await page.evaluate(async url => {
    const response = await fetch(url);
    const image = await createImageBitmap(await response.blob());
    return [response.status, image.width, image.height];
  }, sharedRecord.images[0].url);
  assert.deepEqual(primaryImage, [200, sharedRecord.width, sharedRecord.height]);
  await click("#edit-visit"); await visible('#edit-form [name="comment"]');
  await page.locator('#edit-form [name="comment"]').fill("同事接诊，补片待复核");
  await formSubmit("#edit-form"); await findText("同事接诊，补片待复核");
  await attach("23-LF-正位.jpg");
  const measurements = await checkCaseViewer(page, second);
  await click("#open-early-draft");
  await findText("未取得 AI 结果不代表阴性");
  const earlyFindings = "先阅原片，等待辅助分析。";
  await page.locator('#early-draft-form [name="findings"]').fill(earlyFindings);
  assert.equal(await page.$("#confirm-report"), null);
  assert.equal(await page.$("#archive-visit"), null);
  assert.equal(await page.$("#download-report"), null);
  await formSubmit("#early-draft-form");
  await findText("草稿已保存");
  assert.equal((await detail(second)).report.findings, earlyFindings);
  await click("#close-early-draft");
  await page.reload();
  await click("#open-early-draft");
  assert.equal(await page.$eval('#early-draft-form [name="findings"]', el=>el.value),earlyFindings);
  await click("#close-early-draft");
  await formSubmit("#analyze-form");
  await waitForAnalysis();
  const result = (await records()).find(record => record.id === second);
  assert.equal(result.detections.length, 2);
  assert.equal(result.threshold, 0.20);
  assert.match(result.model, /^YOLO11s-fetlock-640@/);
  assert.equal(result.images.length, 2);
  const [primary, secondary] = result.images.map(image => image.analysis);
  assert.deepEqual(primary.detections, result.detections);
  assert.deepEqual(primary.screening, result.screening);
  assert.equal(secondary.detections.length, 0);
  assert.equal(secondary.screening.predicted_positive, true);
  for (const film of [primary, secondary]) {
    if (pagesURL) assert.equal(film.source, "browser-live");
    assert.match(film.sha256, /^[a-f0-9]{64}$/);
    assert.equal(film.slot_id, "fetlock-fracture");
    assert.equal(film.model, result.model);
    assert.equal(film.threshold, result.threshold);
  }
  assert.equal(result.status, "analyzed");
  assert.equal(result.archived_at, null);
  assert.equal(await page.$("#archive-visit"), null);
  await checkScreening(result, "#analysis-summary");
  await click('[data-result-image="1"]');
  await checkScreening(secondary, "#analysis-summary");
  assert.equal(await page.$(".film-stage.active-pane .detection-boxes rect"), null);
  await click('[data-result-image="primary"]');
  await click('.film-card[data-image-id="1"]');
  assert.equal(await page.$eval(".film-stage.active-pane", el=>el.dataset.imageId), "1");
  await click("#viewer-original");
  await click("#viewer-compare");
  await checkReviewButton(result.detections.length);
  assert.equal(await page.$eval(".film-stage.active-pane", el=>el.dataset.pane), "right");
  await checkBoxLabels();
  await click("#viewer-compare");
  await checkReviewButton(result.detections.length);
  await findText("主片复核区域");
  await click("[data-rename]");
  assert.equal(await page.$eval("#go-to-primary", el=>el.disabled), true);
  await click("#cancel-annotation");
  await click("#viewer-original");
  assert.equal(await page.$eval(".manual-marks",el=>getComputedStyle(el).display),"none");
  assert.equal(await page.$eval(".detection-boxes",el=>getComputedStyle(el).display),"none");
  assert.equal(await page.$eval(".measured-lines",el=>getComputedStyle(el).display),"none");
  await click("#viewer-original");
  assert.notEqual(await page.$eval(".detection-boxes",el=>getComputedStyle(el).display),"none");
  await checkBoxLabels();
  await page.$eval("#analysis-summary", el=>el.scrollIntoView({block:"start"}));
  await page.waitForSelector("#toast:empty");
  await screenshot("clinical-result");
  await click("#nav-reviews");
  for (const filter of ["both", "screen-only"]) {
    const tab = `[data-review-filter="${filter}"]`;
    await click(tab);
    assert.equal(await page.$eval(tab + " b", el => el.textContent), "1");
    await visible(`#queue-list a[href="#report/${second}"]`);
  }
  await click(`#queue-list a[href="#report/${second}"]`);
  await visible("#report-form");
  assert.equal(await page.$eval('#report-form [name="findings"]', el=>el.value),earlyFindings);
  await checkScreening(result, '.model-summary[data-film="primary"]');
  await checkScreening(secondary, '.model-summary[data-film="1"]');
  const findings = "已逐张核对主片与附片，距离和角度已记录。";
  const conclusion = "记录本次运动马球节复查结果。";
  await writeReport(findings, conclusion);
  await click("#save-report-draft");
  await page.waitForFunction(async (id, text) =>
    (await (await fetch("./api/cases/" + id)).json()).report.findings === text, {}, second, findings);
  await page.reload();
  await visible("#report-form");
  assert.equal(await page.$eval('#report-form [name="findings"]', input => input.value), findings);
  assert.equal(await page.$eval('#report-form [name="conclusion"]', input => input.value), conclusion);
  const draft = await detail(second);
  assert.equal(draft.report.author, "朱诗嘉");
  assert.ok(draft.report.revision > 0); assert.equal(draft.archived_at, null);
  assert.equal(draft.status, "analyzed");
  await click("#logout"); await loginMember("wangyiyi");
  await home(); await click(`tr[data-id="${second}"] .horse-cell`);
  await openReport();
  const changeCase = (id, update) => page.evaluate(async (key, fields) =>
    (await fetch("./api/cases/" + key, {method:"PATCH", headers:{"Content-Type":"application/json"},
      body:JSON.stringify(fields)})).status, id, update);
  assert.equal(await changeCase(second, {comment: draft.comment + "（复核前已更新）"}), 200);
  await click("#confirm-report");
  await click("#refresh-report");
  await findText("复核前已更新");
  assert.equal(await page.$eval('#report-form [name="conclusion"]', input => input.value), conclusion);
  await click("#confirm-report");
  await visible("#archive-visit");
  const downloadedReport = await page.$eval("#download-report", async link => {
    const response = await fetch(link.href);
    return {status:response.status, attachment:response.headers.get("content-disposition"), text:await response.text()};
  });
  assert.equal(downloadedReport.status, 200);
  assert.ok(downloadedReport.text.includes("去重 IoU"));
  assert.ok(downloadedReport.attachment.includes(second + "-report.html"));
  assert.ok(downloadedReport.text.includes(conclusion) && downloadedReport.text.includes("复核前已更新"));
  assert.equal(await changeCase(second, {comment: draft.comment}), 200);
  await page.reload();
  await findText("复核前已更新");
  await visible("#archive-visit");
  await findText(conclusion);
  const reviewed = await detail(second);
  assert.equal(reviewed.report.author, "朱诗嘉");
  assert.deepEqual(reviewed.screening, result.screening);
  await checkScreening(reviewed, '.model-summary[data-film="primary"]');
  await checkScreening(secondary, '.model-summary[data-film="1"]');
  assert.deepEqual((await detail(second)).images[1].analysis, secondary);
  assert.match(await page.$eval(".reading-next",node=>node.innerText), /报告已签署/);
  await findText("人工标注 · 主片复核区域");
  await screenshot("clinical-reviewed");
  assert.equal(reviewed.reviewer, "王一伊");
  assert.ok(reviewed.reviewed_at);
  assert.deepEqual(reviewed.images[0].measurements, [measurements.distance]);
  assert.deepEqual(reviewed.images[1].measurements, [measurements.angle]);
  assert.equal(reviewed.status, "reviewed");
  assert.equal(reviewed.archived_at, null);
  await click(`a[href="#case/${second}"]`);
  await visible("[data-annotation-id]");
  assert.equal(await page.$("#go-to-primary"),null);
  assert.equal(await page.$eval('button[data-tool=rectangle]',el=>el.disabled),true);
  assert.equal(await page.$("[data-delete-annotation]"),null);
  assert.equal(await page.$("[data-rename]"),null);
  await page.setViewport({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.screenshot({path:path.join(qaRoot,"clinical-annotations-mobile.png"),fullPage:true});
  await page.setViewport({width:1440,height:960});
  await click("#nav-filing");
  await visible(`#queue-list a[href="#report/${second}"]`);
  await click('[data-filed="yes"]');
  await visible(`#queue-list a[href="#case/${first}"]`);
  assert.equal(await page.$(`#queue-list a[href="#report/${second}"]`), null);
  await click('[data-filed="no"]');
  await click(`#queue-list a[href="#report/${second}"]`);
  await click("#archive-visit");
  await waitForArchive(second);

  await click("#logout"); await loginMember("wangyiyi");
  await home(); await click(`tr[data-id="${second}"] .horse-cell`);
  await findText("同事接诊，补片待复核");
  await visible('#archive-images [data-film="primary"] [data-layer="combined"]');
  const gallery = await page.$eval("#archive-images", async host => {
    const cards = [...host.querySelectorAll('[data-film="primary"] [data-layer]')];
    const layers = await Promise.all(cards.map(async card => {
      const image = card.querySelector("img");
      await image.decode();
      const [png, zip] = card.querySelectorAll("a[download]");
      const payload = await fetch(zip.href);
      const magic = [...new Uint8Array(await payload.arrayBuffer()).slice(0, 4)];
      return {layer:card.dataset.layer, source:image.currentSrc === png.href,
        width:image.naturalWidth, zip:payload.status, magic};
    }));
    return {layers, secondaryAI:!!host.querySelector('[data-film="1"] [data-layer="ai"]'),
      originals:host.querySelectorAll(".archive-original[download]").length};
  });
  assert.deepEqual(gallery.layers.map(layer => layer.layer), ["combined","ai","manual"]);
  for (const layer of gallery.layers) {
    assert.equal(layer.source, true);
    assert.equal(layer.width, reviewed.images[0].width);
    assert.equal(layer.zip, 200);
    assert.deepEqual(layer.magic, [80,75,3,4]);
  }
  assert.equal(gallery.secondaryAI, secondary.detections.length > 0);
  assert.equal(gallery.originals, 2);
  await click('#archive-images [data-layer="manual"] [data-preview]');
  await visible("#record-dialog .expanded-layer");
  await click("#close-layer");
  await click("#open-report");
  await findText("朱诗嘉"); await findText("王一伊"); await findText(conclusion);
  await visible('#archive-images [data-film="primary"] [data-layer="manual"]');
  const signed = await detail(second);
  assert.ok(signed.archived_at); assert.equal(signed.images.length, 2);
  await home(); await page.type("#case-search", "复查备注"); await visible(".row-select");
  await page.waitForFunction(() => document.querySelectorAll(".row-select").length === 1);
  await page.locator("#case-search").fill("");
  await page.select("#status-filter","reviewed");
  await page.waitForFunction(() => document.querySelectorAll(".row-select").length === 1 && document.querySelector("tbody").innerText.includes("阅片用马"));
  await page.select("#status-filter","all");
  await page.waitForFunction(() => document.querySelectorAll(".row-select").length === 2);
  if (pagesURL) await checkLayout(page,"dashboard",qaRoot);
  await page.screenshot({path: path.join(qaRoot, "visit-dashboard.png"),fullPage:true});
  await page.setViewport({width:390,height:844}); await visible("#case-search");
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth),390);
  await page.setViewport({width:1440,height:960});
  await click("#logout"); await loginMember("liqihang");
  const selectBoth = async () => {
    assert.equal(await page.$$eval(".row-select", picks => picks.length), 2);
    if (!await page.$eval("#select-page", item => item.checked)) await click("#select-page");
    await page.waitForFunction(() => document.querySelectorAll(".row-select:checked").length === 2);
  };
  await home(); await selectBoth(); await click("#batch-delete"); await click("#cancel-delete");
  assert.equal((await records()).length, 2);
  await selectBoth(); await click("#batch-delete"); await click("#confirm-delete");
  await page.waitForFunction(async () => (await (await fetch("./api/cases")).json()).length === 0);
  await page.reload(); await visible("#new-visit"); assert.equal((await records()).length,0);
  await click("#logout"); await loginMember("wangyiyi"); assert.deepEqual(await records(), []);
  const noFindingId = await uploadPrimary("零候选复核", "23-LF-正位.jpg", true);
  await formSubmit("#analyze-form");
  await waitForAnalysis();
  const noFinding = (await records()).find(record => record.id === noFindingId);
  if (pagesURL) assert.equal(noFinding.images[0].analysis.source, "browser-live");
  assert.equal(noFinding.detections.length, 0);
  await checkScreening(noFinding, "#analysis-summary");
  console.log("Verified persisted screening and detections:", JSON.stringify([result,noFinding].map(record => ({
    film:record.images[0].filename, screening:record.screening, detector:record.model, boxes:record.detections.length
  }))));
  assert.equal(await page.$eval("#analysis-summary.no-detections", el => {
    const bounds = el.getBoundingClientRect();
    return el.innerText.includes("未定位到候选区域") && bounds.top >= 0 && bounds.bottom <= innerHeight
      && bounds.bottom <= document.querySelector("#viewer-host").getBoundingClientRect().top;
  }), true);
  await page.waitForSelector("#toast:empty");
  await screenshot("clinical-screening-disagreement");
  await page.setViewport({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await screenshot("clinical-screening-disagreement-mobile");
  await checkReviewButton(0);
  await page.setViewport({width:1440,height:960});
  await openReport(); await writeReport("　", " ");
  await click("#confirm-report"); await visible("#sign-empty-review");
  assert.equal((await detail(noFindingId)).status, "analyzed");
  await click("#cancel-empty-review");
  assert.equal(await page.$eval("#record-dialog", element => element.open), false);
  assert.equal((await detail(noFindingId)).reviewed_at, null);
  await click("#confirm-report"); await visible("#sign-empty-review"); await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector("#record-dialog").open);
  assert.equal((await detail(noFindingId)).report.revision, 0);
  await click("#confirm-report"); await click("#sign-empty-review"); await visible("#archive-visit");
  await findText("复核人已确认留空提交");
  assert.match(await page.$eval(".reading-next",node=>node.textContent), /已确认本次人工所见与结论留空/);
  assert.equal((await detail(noFindingId)).empty_review_confirmed, true);
  await click("#archive-visit"); await waitForArchive(noFindingId);
  await home(); await click(".row-delete"); await click("#confirm-delete");
  await page.waitForFunction(async () => (await (await fetch("./api/cases")).json()).length === 0);
  await click("#nav-work"); await visible("#visit-form");
  const catalog = await page.evaluate(async () => (await fetch("./api/demo-images")).json());
  assert.equal(new Set(catalog.map(sample => sample.filename)).size, 84);
  const drawSample = async (previous = "") => {
    await click("#draw-sample");
    await page.waitForFunction(old => {
      const file = document.querySelector("#image-file").files[0];
      const preview = document.querySelector("#image-preview");
      return file && file.name !== old && !preview.hidden && preview.complete && preview.naturalWidth > 0;
    }, {}, previous);
    const filename = await page.$eval("#image-file", input => input.files[0].name);
    const sample = catalog.find(entry => entry.filename === filename);
    assert.ok(sample, "Selected film must belong to the 84-film catalog");
    const picked = await page.$eval("#visit-form", form => ({
      projection:form.elements.projection.value, quality:form.elements.quality_confirmed.checked,
      horse:form.elements.horse_name.value
    }));
    assert.equal(picked.projection, sample.projection);
    assert.equal(picked.quality, false);
    return {sample, horse:picked.horse};
  };
  await visible("#sample-reel");
  await page.setViewport({width:390,height:844});
  await click(".sample-next");
  await page.waitForFunction(() => document.querySelector(".sample-picker").scrollLeft > 0);
  assert.equal(await page.$eval("#image-file", input => input.files.length), 0);
  await click(".sample-prev");
  await page.waitForFunction(() => document.querySelector(".sample-picker").scrollLeft < 1);
  await page.focus(".sample-choice");
  await page.keyboard.press("End");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.id), "8");
  await page.keyboard.press("Home");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.id), "16");
  assert.equal(await page.$eval("#image-file", input => input.files.length), 0);
  await page.setViewport({width:1440,height:960});
  const featuredName = "16-侧位.jpg";
  const choices = await page.$$eval("#featured-samples [data-sample]", buttons => buttons.map(button => ({
    id:button.dataset.id, file:button.dataset.sample, visible:button.getClientRects().length > 0
  })));
  assert.deepEqual(choices.map(button => [button.id, button.file]), [
    ["16",featuredName], ["23","23-LF-正位.jpg"], ["56","XR-057.jpg"], ["8","XR-083.jpg"]
  ]);
  assert.ok(choices.every(button => button.visible));
  for (const file of ["XR-057.jpg","XR-083.jpg"]) {
    await click(`[data-sample="${file}"]`);
    await visible(`[data-sample="${file}"][aria-pressed=true]`);
    assert.equal(await page.$eval("#image-file", input => input.files[0].name), file);
    assert.equal(await page.$$eval("[data-sample][aria-pressed=true]", buttons => buttons.length), 1);
  }
  const [featuredResponse] = await Promise.all([
    page.waitForResponse(response => decodeURI(new URL(response.url()).pathname) === new URL("api/demo-images/", base).pathname + featuredName),
    click(`[data-sample="${featuredName}"]`)
  ]);
  await visible("#image-preview");
  await visible(`[data-sample="${featuredName}"][aria-pressed=true]`);
  await visible("#sample-reel");
  assert.equal(await page.$eval("#image-file", input => input.files[0].name), featuredName);
  const featuredUrl = featuredResponse.headers()["content-location"];
  const featuredIndex = catalog.findIndex(sample => sample.url === featuredUrl);
  assert.ok(featuredIndex >= 0, "Recommended film needs a matching catalog entry");
  // Target the featured film's slot in an unfiltered catalog, for this draw only.
  await page.evaluate(value => {
    const original = Math.random;
    Math.random = () => { Math.random = original; return value; };
  }, (featuredIndex + 0.5) / catalog.length);
  const firstDraw = await drawSample(featuredName);
  await visible("#sample-reel");
  assert.notEqual(firstDraw.sample.url, featuredUrl);
  assert.equal(firstDraw.horse, firstDraw.sample.horse_name);
  await page.locator("#horse-name").fill("随机样片复核");
  await click('#visit-form [name="quality_confirmed"]');
  const {sample, horse} = await drawSample(firstDraw.sample.filename);
  assert.equal(horse, "随机样片复核");
  assert.deepEqual(await records(), []);
  if (!sample.projection) await page.select('#visit-form [name="projection"]', "其他");
  await click('#visit-form [name="quality_confirmed"]');
  await formSubmit("#visit-form"); await visible("#analyze-form");
  const [randomVisit] = await records();
  const singleFieldId = randomVisit.id;
  assert.equal(randomVisit.filename, sample.filename);
  assert.equal(randomVisit.horse_name, horse);
  assert.equal(randomVisit.projection, sample.projection || "其他");
  const sameImage = await page.evaluate(async (catalogURL, savedURL) => {
    const readBytes = async url => new Uint8Array(await (await fetch(url)).arrayBuffer());
    const [source, stored] = await Promise.all([readBytes(catalogURL), readBytes(savedURL)]);
    return source.length > 0 && source.length === stored.length && source.every((value, i) => value === stored[i]);
  }, sample.url, randomVisit.images[0].url);
  assert.equal(sameImage, true, "Normal upload must preserve the selected original film");
  await formSubmit("#analyze-form"); await waitForAnalysis();
  const randomResult = await detail(singleFieldId);
  assert.match(randomResult.model, /^YOLO11s-fetlock-640@/);
  if (pagesURL) assert.equal(randomResult.images[0].analysis.source, "browser-live");
  await checkScreening(randomResult, "#analysis-summary");
  await openReport();
  await writeReport("", "需核对侧位片。");
  await click("#confirm-report"); await visible("#archive-visit");
  assert.equal((await detail(singleFieldId)).empty_review_confirmed, false);
  assert.equal((await detail(singleFieldId)).review_note, "需核对侧位片。");
  await click("#archive-visit"); await waitForArchive(singleFieldId);
  await home(); await page.type("#case-search", horse);
  await click(`tr[data-id="${singleFieldId}"] .horse-cell`);
  await findText(sample.filename);
  await click("#open-report"); await findText("需核对侧位片。");
  if (experimentalFiles) await checkExperimental(browser, base, experimentalFiles, qaRoot);
  else if (pagesURL) await checkRelease(page, base);
  assert.deepEqual(errors, []);
  console.log("PASS: random draw and replacement from 84 films, shared visits, primary-film review with and without candidate boxes, all four reading-guide branches and legacy records, two-film comparison, annotations, live inference, signatures, archive, search and mobile layout.");
  }
} finally {
  try { await browser?.close(); }
  finally { await service?.close(); }
}
