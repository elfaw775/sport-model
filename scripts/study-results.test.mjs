import test from "node:test";
import assert from "node:assert/strict";
import { filmAnalysis, reportResults, reviewResultKeys, signalText } from "../backend/static/study-results.js";
import { modelPicker } from "../backend/static/model-picker.js";

const screened = {screening:{predicted_positive:true, model:"screen", threshold:.4, score:.7}, detections:[]};
const localized = {screening:{...screened.screening, predicted_positive:false, score:.1}, detections:[{score:.8}]};

test("review counts cannot merge screening and boxes from different views", () => {
  const images = [screened, localized, screened, null].map((analysis, i) => ({
    id: i ? String(i) : "primary", projection: i ? "正位" : "侧位", analysis
  }));
  assert.deepEqual([...reviewResultKeys({images})], ["screen-only", "boxes-only", "reference"]);
  assert.match(signalText(screened), /筛查可疑.*0 框/);
  assert.match(signalText(null), /未分析/);
  const html = reportResults({images}, String);
  assert.match(html, /附图 1 · 正位[^]*核对附图 1 上编号/);
  assert.match(html, /附图 3 · 正位[^]*此片未分析/);
});

test("only the historical primary can inherit an old study's summary", () => {
  const record = {model:"legacy", detections:[{score:.45}]};
  assert.equal(filmAnalysis(record, {id:"primary"}), record);
  assert.equal(filmAnalysis(record, {id:"primary", analysis:null}), null);
  assert.equal(filmAnalysis(record, {id:"1"}), null);
});

test("only detectors packaged for the chosen examination can be selected", () => {
  const slot = {id:"fetlock-fracture", detector:"v2", screening:"screen.onnx", status:"active"};
  const other = {id:"carpus-osteophyte", status:"planned"};
  const catalog = {screening:{file:slot.screening}, detectors:[
    {key:"v2", slot_id:slot.id}, {key:"v3", slot_id:slot.id, experimental:true}, {key:"other", slot_id:other.id}
  ]};
  const picker = modelPicker([slot,other], catalog, String);
  const select = value => picker.selection({elements:{detector:{value}}}, slot).key;
  assert.equal(picker.available(other), false);
  assert.equal(picker.available({...slot, screening:"different.onnx"}), false);
  assert.equal(picker.selection({elements:{}},slot).key, "v2");
  assert.equal(select("v3"), "v3");
  assert.throws(() => select("other"), /不匹配/);
});

test("a saved experimental selection requires an explicit replacement if the server withdraws it", () => {
  const slot = {id:"fetlock-fracture", site:"球节", lesion:"骨折", detector:"v2", status:"active"};
  const picker = modelPicker([slot], {detectors:[{key:"v2",slot_id:slot.id}]}, String);
  assert.equal(picker.detectorField(slot, "v2"), "");
  assert.match(picker.detectorField(slot, "v3", {saved:true}), /disabled selected value=""/);
  assert.throws(() => picker.selection({elements:{detector:{value:""}}}, slot), /不匹配/);
  assert.equal(picker.selection({elements:{detector:{value:"v2"}}}, slot).key, "v2");
});
