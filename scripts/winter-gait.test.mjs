import assert from "node:assert/strict";
import test from "node:test";
import { horsePose, stride, contacts, crossing } from "../backend/static/winter-gait.js";

test("each supporting hoof travels with the snow through breakover", () => {
  for (const [index, [plant, duration, x]] of contacts.entries()) {
    for (let i = 0; i <= 24; i++) {
      const elapsed = duration * i / 24;
      const { hoof, near } = horsePose(1 + (plant + elapsed) / 12, 10).legs[index];
      assert.ok(Math.abs(hoof[0] + stride * elapsed / 12 - x) < 1e-6);
      assert.ok(Math.abs(hoof[1] + (near ? 6 : 9)) < 1e-6);
    }
  }
});

test("the four hooves clear both uprights, then settle back into the same gait", () => {
  assert.deepEqual(horsePose(0, 0).legs, horsePose(0, 10).legs);
  const crossed = new Set();
  for (let i = 0; i <= 480; i++) {
    const tick = i / 240;
    const rail = (crossing - tick) * stride;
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
          assert.ok(Math.hypot(...delta) < (name === "hoof" ? 2 : .8),
            `leg ${index}, ${name} snapped at sample ${i}`);
        }
      }
      previous = last;
      last = legs;
    }
  }
});

test("the carpus and hock bend in opposite directions and pasterns never fold back", () => {
  for (const start of [1, 10]) {
    for (let i = 0; i <= 720; i++) {
      const { legs } = horsePose(i / 240, start);
      for (const {upper, knee, ankle, hoof, front} of legs) {
        const dx = knee[0] - upper[0], dy = knee[1] - upper[1];
        const sx = ankle[0] - knee[0], sy = ankle[1] - knee[1];
        const px = hoof[0] - ankle[0], py = hoof[1] - ankle[1];
        assert.ok((dx * sy - dy * sx) * (front ? 1 : -1) > 0, "reversed joint at " + i);
        assert.ok(sx * px + sy * py > 0, "pastern folded back at " + i);
      }
    }
  }
});
