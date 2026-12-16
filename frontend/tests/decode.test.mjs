import assert from "node:assert/strict";
import test from "node:test";
import {decode} from "../pages/decode.js";

const v2 = {threshold:.20, nms_iou:.50};
const size = {width:210, height:100};
const box = {...size, left:0, top:0};
function output() {
  const data = new Float32Array(5*8400);
  [[40,55,60,130,180], [40,40,40,40,40], [60,60,60,60,60],
    [60,60,60,60,60], [.9,.8,.7,.1,.6]].forEach((values, i) => data.set(values, i*8400));
  return {data, dims:[1,5,8400]};
}

test("V2 removes a 60% overlap, preserves the 50% boundary and a distant lesion", () => {
  assert.deepEqual(decode(output(), size, box, v2).map(b => b.x1), [10,30,150]);
  assert.deepEqual(decode(output(), size, box, {...v2, nms_iou:.7}).map(b => b.x1), [10,25,150]);
});

test("decode restores non-square image coordinates and rejects missing policy", () => {
  const hits = decode(output(), {width:420, height:150}, {...box, top:10}, v2);
  assert.deepEqual(hits.map(b => [b.x1,b.y1,b.x2,b.y2]), [[20,0,140,90],[60,0,180,90],[300,0,420,90]]);
  assert.throws(() => decode(output(), size, box, {threshold:.20}), /去重参数/);
});
