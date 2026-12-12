import assert from "node:assert/strict";
import test from "node:test";
import { crystals } from "../backend/static/frost.js";

test("the header crystals grow, drift down, then dissolve before respawning", () => {
  const first = t => crystals(910,84,t)[0];
  const [seed, sprout, flake, fall, melt] = [4,4.9,6,8.1,10].map(first);
  assert.ok(seed.growth < sprout.growth && sprout.growth < flake.growth);
  assert.equal(flake.growth, 1);
  assert.ok(fall.y > flake.y && fall.x !== flake.x && fall.angle !== flake.angle);
  assert.ok(melt.alpha < fall.alpha && melt.scale < fall.scale);
});

test("snow stays clear of the title and progress controls at phone and desktop widths", () => {
  assert.deepEqual(crystals(0,80,0), []);
  for (const [width,height] of [[38,70],[80,76],[213,76],[960,90],[1280,90]]) {
    for (let i=0; i<480; i++) {
      const flakes = crystals(width,height,i/12);
      assert.ok(flakes.some(f => f.alpha > .25));
      for (const {x,y,growth,radius,scale} of flakes) {
        const extent = (radius*growth+2)*scale; // includes tip facets
        assert.ok(Math.min(x,width-x,y,height-y) >= extent);
      }
    }
  }
});
