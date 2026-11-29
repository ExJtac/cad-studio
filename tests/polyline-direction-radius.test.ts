import assert from "node:assert/strict";
import { test } from "node:test";
import { polylineArcByRadius } from "../src/polyline-draft.ts";

test("radius uses the exact endpoint difference at the diameter boundary", () => {
  const start = { x: 0, y: 0 };
  const end = { x: 2, y: 0 };
  const step = 2 ** -120;
  assert.equal(end.x - step, end.x);
  assert.equal(end.x + step, end.x);

  for (const radius of [1, -1]) {
    assert.equal(polylineArcByRadius(start, end, radius).bulge, 1);
    assert.equal(polylineArcByRadius(start, end, radius, true).bulge, -1);
    assert.throws(() => polylineArcByRadius({ x: -step, y: 0 }, end, radius), /farther apart than the arc diameter/);
    assert.throws(() => polylineArcByRadius({ x: step, y: 0 }, end, radius), /precision/);
  }
});
