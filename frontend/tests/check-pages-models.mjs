import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import path from "node:path";

const digest = "9ac2e46b90628bddae8e7542b01fa5b9828d6086e172d555446808f5633919db";
const model = "YOLO11s-fetlock-v3-exp-640@" + digest.slice(0,12);
const v2 = "YOLO11s-fetlock-640@61286f939c6a";
const resources = worker => worker.evaluate(() => performance.getEntriesByType("resource").map(r => r.name));
const workerOf = page => page.workers().find(w => new URL(w.url()).pathname.endsWith("/inference.js"));
const timeout = 240000;

export async function checkLayout(page, name, root) {
  for (const [width,height] of [[1440,960],[390,844]]) {
    await page.setViewport({width,height});
    await page.evaluate(async () => Promise.all([...document.images].map(im => im.decode().catch(() => {}))));
    const result = await page.evaluate(() => {
      const all = selector => [...document.querySelectorAll(selector)];
      const breaks = all("#navigation a,#crumb,.research").filter(el => {
        if (!el.getClientRects().length) return false;
        const range = document.createRange();
        range.selectNodeContents(el.lastChild);
        return range.getClientRects().length !== 1;
      });
      return {
        width:document.documentElement.scrollWidth, breaks:breaks.map(el=>el.textContent),
        scrollable:all(".sample-picker").some(el => el.scrollWidth > el.clientWidth),
        arrows:all("#sample-reel > button").filter(el => el.getClientRects().length).length,
        samples:all(".sample-choice").map(el => [el.offsetTop,el.getBoundingClientRect().bottom,el.querySelector("img").naturalWidth])
      };
    });
    assert.equal(result.width,width,name);
    assert.deepEqual(result.breaks,[],name);
    if (name === "new") {
      assert.equal(result.samples.length,4);
      assert.equal(new Set(result.samples.map(row => row[0])).size,1);
      assert.equal(result.scrollable, width === 390, "Show all four films when they fit, scroll on narrow screens");
      assert.equal(result.arrows, width === 390 ? 2 : 0);
      assert.ok(result.samples.every(([,bottom,w]) => w && (width === 390 || bottom <= height)));
    }
    await page.screenshot({path:path.join(root,`pages-${name}-${width}.png`)});
  }
  await page.setViewport({width:1440,height:960});
}

export function assertNoCatalogRequests(urls) {
  const lookups = urls.filter(url => /\/models\/(?:detectors|dinov2-fetlock-84)\.json$/.test(new URL(url).pathname));
  assert.deepEqual(lookups, [], "Model selection should use the embedded catalog");
}

export async function checkColdStart(page) {
  const urls = [...await resources(workerOf(page)), ...await resources(page)];
  assertNoCatalogRequests(urls);
  const {catalogText, catalogHash} = await page.evaluate(async () => {
    const version = document.querySelector('meta[name="workbench-version"]').content;
    const {catalogText, catalogHash} = await import("./model-pins.js?v=" + version);
    return {catalogText, catalogHash};
  });
  assert.equal(createHash("sha256").update(catalogText).digest("hex"), catalogHash);
  const catalog = JSON.parse(catalogText);
  assert.equal(catalog.default,"v2");
  assert.equal(catalog.detectors[0].nms_iou, .5);
  assert.equal(catalog.detectors[0].threshold, .2);
  const exp = catalog.detectors.find(d => d.key === "v3");
  const filesFor = hash => catalog.pack.files.find(f => f.sha256 === hash).parts.map(p => p.sha256 + ".bin");
  for (const sha of [catalog.detectors[0].sha256,catalog.screening_sha256,catalog.wasm_sha256]) {
    for (const part of filesFor(sha)) assert.ok(urls.some(url => url.endsWith(part)), part);
  }
  if (!exp) {
    assert.equal(await page.$("#detector-key"), null);
    return null;
  }
  assert.equal(exp.sha256,digest);
  assert.equal(exp.model_id,model);
  const bytes = await readFile(new URL("../../backend/models/" + exp.filename,import.meta.url));
  assert.equal(createHash("sha256").update(bytes).digest("hex"),digest);
  const files = filesFor(digest);
  assert.ok(!urls.some(url => files.some(file=>url.endsWith(file)) || /v3[^/]*\.(?:json|onnx)$/.test(new URL(url).pathname)), "Unexpected experimental download");
  console.log("Verified cold V2 preparation without V3 requests");
  return files;
}

// Import the same versioned module as the page. A bare URL would create a
// second worker, so injected failures would never reach the app under test.
async function warmV2(page, base) {
  await page.evaluate(async root => {
    const entry = document.querySelector('script[type="module"][src]');
    const client = new URL("model-client.js", root);
    client.search = new URL(entry.src).search;
    await (await import(client.href)).prepareModels(undefined, "v2");
  }, base);
}

// Inject a network fault inside the actual worker after a V2 warm-up. Reset on failure
// creates a clean worker, so the retry goes to the real server and verifies every byte.
async function failParts(page, files) {
  await workerOf(page).evaluate(parts => {
    const request = self.fetch.bind(self);
    self.fetch = (url,options) => parts.some(file => String(url).endsWith(file))
      ? Promise.resolve(new Response(null,{status:503})) : request(url,options);
  },files);
}

async function observe(page) {
  await page.evaluateOnNewDocument(() => {
    window.inferenceMessages = [];
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", ({data}) => window.inferenceMessages.push(data));
      }
    };
  });
}

// The isolated test profile has no user records. Seed one old entry, then
// verify its read-only archive still works without loading the previous app.
export async function checkRelease(page, base) {
  const result = await page.evaluate(async root => {
    const version = document.querySelector('meta[name="workbench-version"]').content;
    const client = await import(new URL("model-client.js?v=" + version, root).href);
    const film = await fetch(new URL("samples/XR-057.jpg",root)).then(r => r.blob());
    return client.analyzeFilm(film, "v2");
  }, base);
  assert.equal(result.model, v2);
  assert.equal(result.nms_iou, .5);
  assert.equal(result.detections.length, 1, "Film 56 has a duplicate at NMS 0.70");
  await page.goto(base + "legacy/");
  await page.waitForFunction(() => document.querySelector("#status")?.textContent.includes("尚无"));
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open("horse_lesion", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("records", {keyPath:"id"});
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("records","readwrite");
      tx.objectStore("records").add({id:3, filename:"<b>legacy</b>", n:2, created_at:"2026-11-01",
        thumb:document.createElement("canvas").toDataURL()});
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
  }));
  await page.reload();
  await page.waitForSelector("#list a[download]");
  assert.equal(await page.$eval("#list strong", el => el.textContent), "<b>legacy</b>");
  assert.equal(await page.$("form, input, button, #list b"), null);
  console.log("Verified V2 deduplication on XR-057 and the read-only local archive");
}

export async function checkExperimental(browser, base, files, root) {
  const reports = JSON.parse(await readFile(new URL("../static/example-reports-v3.json",import.meta.url)));
  for (const mode of ["examples","workspace"]) {
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror",err => errors.push(err.message));
    await observe(page);
    const wait = selector => page.waitForSelector(selector,{visible:true,timeout});
    const click = async selector => { await wait(selector); await page.click(selector); };
    const content = selector => page.$eval(selector, el=>el.textContent);
    const checkBytes = async () => {
      const urls = await resources(workerOf(page));
      assertNoCatalogRequests([...urls, ...await resources(page)]);
      for (const file of files) assert.ok(urls.some(url=>url.endsWith("/"+file)), file);
      console.log(mode, "verified pinned manifest and",files.length,"parts",digest);
    };
    if (mode === "examples") {
      await page.goto(base + "static/examples.html#18");
      await wait("#run-example");
      assertNoCatalogRequests(await resources(page));
      assert.ok((await content(".model-version")).includes(v2));
      assert.equal((await page.$$("#example-ai rect")).length, 1);
      assert.match(await content("#example-book"), /预计算报告/);
      await Promise.all([page.waitForNavigation(), click('[data-example-detector="v3"]')]);
      await wait("#run-example");
      assert.equal(page.url(), base + "static/examples.html?detector=v3#18");
      assert.equal(await page.$eval('.example-actions a', a => a.href), base + "?detector=v3#new");
      assert.equal(await page.$eval('.examples-return', a => a.href), base + "?detector=v3#new");
      assert.equal((await page.$$("#example-ai rect")).length, 2);
      const entry = await page.$eval('script[type="module"][src]', script => script.src);
      assert.ok(new URL(entry).searchParams.get("v"));
      assert.ok((await resources(page)).includes(base + "static/example-reports-v3.json" + new URL(entry).search));
      await checkLayout(page,"example",root);
      await click('[data-toggle="example-reference"]');
      assert.equal(await page.$eval("#example-reference",el=>el.getAttribute("visibility")),"visible");
      await click('[data-toggle="example-ai"]');
      assert.equal(await page.$eval("#example-ai",el=>el.getAttribute("visibility")),"hidden");
      await click('[data-toggle="example-ai"]');
      assert.equal(workerOf(page),undefined);
      await warmV2(page, base);
      await failParts(page,files);
      await click("#run-example");
      await wait('#live-result[data-state="failed"]');
      assert.match(await content("#live-result"),/实测失败.*503/);
      assert.doesNotMatch(await content("#live-result"),/0 框/);
      for (const record of reports) {
        await page.evaluate(id => location.hash=id,record.id);
        await page.waitForFunction(id => document.title.startsWith(id),{},record.id);
        assert.match(await content(".model-version"),/实验版 V3/);
        await click("#run-example");
        await page.waitForFunction(()=>document.querySelector("#live-result").dataset.state !== "running",{timeout});
        const text = await content("#live-result");
        assert.ok(text.includes("与预计算结果一致") && text.includes(digest),text);
        const actual = await page.evaluate(() => window.inferenceMessages.filter(m=>m.result?.model).at(-1).result);
        assert.equal(actual.model,model);
        assert.equal(actual.sha256,digest);
        assert.equal(actual.detections.length,record.detections.length);
        assert.notEqual(record.width,record.height);
        if (!actual.detections.length) assert.match(text,/实测已完成[\s\S]*未定位到候选区域（0 框）/);
        const diffs = actual.detections.map((b,i) => {
          const target = record.detections[i];
          const px = Math.max(...["x1","x2","y1","y2"].map(k=>Math.abs(b[k]-target[k])));
          const score = Math.abs(b.score-target.score);
          assert.ok(px<.1 && score<.0001);
          return {px,score};
        });
        console.log(record.public_filename,record.width,record.height,actual.model,actual.detections.length,"boxes",diffs);
        if (record.id === "18") await checkBytes();
      }
      assert.deepEqual(await page.evaluate(() => indexedDB.databases()),[]);
    } else {
      await page.goto(base+"?detector=v3#new");
      await wait("#login-form");
      await page.select("[name=username]","wangyiyi");
      await page.type("[name=password]","wangyiyisportsHorse");
      await click("#login-form button");
      await wait("#detector-key");
      assert.equal(new URL(page.url()).search,"");
      const pick = () => page.$eval("#detector-key",el=>el.value);
      assert.equal(await pick(),"v3");
      assert.equal(await page.$eval("#quick-examples",a => a.href), base + "static/examples.html?detector=v3");
      const upload = async (id,key) => {
        assert.equal(await pick(),key);
        await click(`.sample-choice[data-id="${id}"]`);
        await wait(".sample-choice[aria-pressed=true]");
        await click("[name=quality_confirmed]");
        await click('#visit-form [type=submit]');
        await wait("#analyze-form");
        assert.equal(await pick(),key);
      };
      const read = () => page.evaluate(async () => (await fetch("./api/cases/"+location.hash.split("/")[1])).json());
      const analyze = async () => {
        assert.equal(await page.$("#local-inference"), null);
        await click('#analyze-form button[type="submit"]');
      };
      await upload(16,"v3");
      await warmV2(page, base);
      await failParts(page,files);
      await analyze();
      await wait("#analysis-summary.analysis-failed .error:not([hidden])");
      assert.match(await content("#analyze-form .error"),/503/);
      assert.equal((await read()).status,"uploaded");
      assert.equal((await read()).model,null);
      assert.equal(await page.$("#open-report"),null);
      await analyze();
      await wait("#open-report");
      await checkBytes();
      const record = await read();
      assert.equal(record.model,model);
      assert.equal(record.images[0].analysis.source,"browser-live");
      assert.match(await content("#analysis-summary"), /本机实时推理/);
      assert.equal(await page.evaluate(() => window.inferenceMessages.filter(m => m.result?.model).length),1);
      assert.equal(record.detections.length,3);
      const repeat = await page.evaluate(async id => (await fetch("./api/cases/"+id+"/analyze",{method:"POST"})).status, record.id);
      assert.equal(repeat,409);
      await wait(".detection-boxes rect");
      assert.equal((await page.$$(".detection-boxes rect")).length,3);
      await checkLayout(page,"v3-case",root);
      await click("#open-report");
      await wait("#report-form");
      assert.ok((await content(".model-version")).includes(model));
      await checkLayout(page,"v3-report",root);
      await page.type("#report-form [name=findings]","测试复核");
      await click("#confirm-report");
      await wait("#download-report");
      assert.ok(await page.$eval("#download-report",async (a,id)=>(await (await fetch(a.href)).text()).includes(id),model));
      const signed = await page.evaluate(async id => (await fetch("./api/cases/"+id+"?include_signed_evidence=true")).json(),record.id);
      assert.equal(signed.signed_evidence.model,model);
      assert.equal(signed.signed_evidence.images[0].analysis.source,"browser-live");
      await click("#nav-work");
      await wait("#visit-form");
      await upload(23,"v2");
      await page.select("#detector-key","v3");
      await analyze();
      await wait("#open-report");
      assert.match(await content("#analysis-summary"),/分析完成[\s\S]*未定位到候选区域/);
      assert.equal((await read()).model,model);
      await click("#nav-work");
      await wait("#visit-form");
      await upload(16,"v2");
      await analyze();
      await wait("#open-report");
      assert.equal((await read()).model,v2);
      assert.equal((await read()).detections.length,2);
      assert.ok(await page.evaluate(()=>window.inferenceMessages.some(m=>m.stage?.includes("已释放 实验版 V3"))));
      assert.equal(await page.evaluate(() => window.inferenceMessages.filter(m => m.result?.model).length),3);
      assert.ok(!(await resources(page)).some(url => /analyze-samples|sample-results|example-reports/.test(url)));
      console.log("Verified live inference by default, failure/retry, overlays, signed evidence, HTML, zero detections and V3 → V2 release");
    }
    assertNoCatalogRequests([...await resources(page), ...await resources(workerOf(page))]);
    assert.deepEqual(errors,[]);
    await context.close();
  }
}
