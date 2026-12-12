import assert from "node:assert/strict";
import test from "node:test";
import { horsePose, stride } from "../backend/static/winter-gait.js";

test("each supporting hoof travels with the snow through breakover", () => {
  for (const [index, phase] of [0, .36, .15, .515].entries()) {
    for (let i = 0; i <= 24; i++) {
      const elapsed = i / 100;
      const { hoof, pastern, front, near } = horsePose(phase + elapsed, 10).legs[index];
      // Rotate the hoof back to the contact point on its sole.
      const ground = hoof[0] + 3 * Math.cos(pastern) + stride * elapsed;
      assert.ok(Math.abs(ground - (front ? 113 : -14)) < 1e-6);
      assert.ok(Math.abs(hoof[1] + (near ? 6 : 9)) < 1e-6);
    }
  }
});

test("the four hooves clear both uprights, then settle back into the same gait", () => {
  const crossed = new Set();
  for (let i = 0; i <= 480; i++) {
    const tick = i / 240;
    const rail = (.84 - tick) * stride;
    for (const [index, leg] of horsePose(tick, 0).legs.entries()) {
      const [x, y] = leg.hoof;
      if (Math.abs(x - rail) <= 40) {
        assert.ok(-y - 6 > 83, 'hoof caught the rail');
        crossed.add(index);
      }
    }
  }
  assert.equal(crossed.size, 4);
  const running = horsePose(2, 10);
  const recovered = horsePose(2, 0);
  assert.ok(Math.abs(recovered.y - running.y) < 1e-6);
  assert.deepEqual(recovered.legs.map(l => l.hoof), running.legs.map(l => l.hoof));
});

test("joint velocity remains continuous across extension, stride seams and landing", () => {
  // Sample at a fixed distance so the bound is independent of browser refresh rate.
  for (const start of [1, 10]) {
    let previous, last;
    for (let i = 0; i <= 360; i++) {
      const { legs } = horsePose(i / 120, start);
      if (previous) for (const [index, leg] of legs.entries()) {
        for (const name of ["origin", "upper", "knee", "ankle", "hoof"]) {
          const delta = leg[name].map((value, n) =>
            value - 2 * last[index][name][n] + previous[index][name][n]);
          assert.ok(Math.hypot(...delta) < (start === 1 ? 1.2 : .8),
            `leg ${index}, ${name} snapped at sample ${i}`);
        }
      }
      previous = last;
      last = legs;
    }
  }
});
