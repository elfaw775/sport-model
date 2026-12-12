import assert from "node:assert/strict";
import {test} from "node:test";
import {namedProjection, reconcileView} from "../backend/static/projection-fields.js";
import {classifyProjection} from "../backend/static/projection.js";

test("view names distinguish the exposure from lesion laterality", () => {
  for (const [name, expected] of [
    ["142-正位 外侧髁不完全骨折.jpg", "正位"], ["14-侧位+正位.jpg", "正位+侧位"],
    ["DSC 正＋侧，P1 骨折.png", "正位+侧位"], ["64-RF-正位 + 斜位.jpg", "正位+斜位"],
    ["LM-正位.jpg", "冲突"], ["非正位.jpg", "冲突"], ["侧位-正位.png", "冲突"],
    ["1-DLPaMO.jpg", "斜位"], ["48-LF-DMPLO.jpg", "斜位"], ["26-LF-DP.jpg", "正位"],
    ["14-LF-LM.jpg", "侧位"], ["XR-018.jpg", ""], ["left.jpg", ""]
  ]) assert.equal(namedProjection(name), expected, name);
});

test("never silently resolve a disagreement or substitute a single view for a composite", () => {
  assert.equal(reconcileView("正位", "侧位")[0], "");
  assert.equal(reconcileView("正位+斜位", "正位")[0], "正位+斜位");
  assert.equal(reconcileView("", "侧位")[0], "侧位");
  assert.equal(reconcileView("", "未确认")[0], "");
  assert.equal(reconcileView("正位", "未确认")[0], "正位");
  assert.equal(reconcileView("冲突", "正位")[0], "");
});

test("flat, landscape and colored inputs cannot get automatic suggestions", () => {
  const pixels = new Uint8ClampedArray(4*64*96);
  assert.equal(classifyProjection(pixels,64,96).projection,"未确认");
  for (let i=0; i<pixels.length; i+=4) pixels[i] = i % 256;
  assert.equal(classifyProjection(pixels,64,96).projection,"未确认");
  assert.equal(classifyProjection(pixels,96,64).projection,"未确认");
});
