import assert from "node:assert/strict";
import { test } from "node:test";
import { polylineArcByCenterAngle, polylineArcByCenterChord, polylineArcByCenterRay } from "../src/polyline-draft.ts";

test("center-based endpoints retain their signed local displacement through cancellation", () => {
  const start = { x: 0, y: 0 };
  const radius = 2 ** 39;
  const center = { x: 0, y: -radius };
  const smallAngle = -(180 / Math.PI) / radius;
  const segments = [
    polylineArcByCenterRay(start, center, { x: 1, y: 0 }, true),
    polylineArcByCenterAngle(start, center, smallAngle),
    polylineArcByCenterChord(start, center, 1, true),
  ];
  for (const segment of segments) {
    assert.equal(segment.start, start);
    assert.deepEqual(segment.end, { x: 1, y: -(2 ** -40) });
    assert.deepEqual(segment.arc.center, center);
    assert.equal(segment.arc.radius, radius);
  }
  assert.throws(
    () => polylineArcByCenterChord({ x: 1e16, y: 0 }, { x: 1e16, y: -radius }, 1, true),
    /precision/,
  );
});

test("the common exact diagonal components prevent a spurious ordinate at a centered endpoint", () => {
  const coordinate = 2 ** 200;
  const segment = polylineArcByCenterAngle({ x: coordinate, y: coordinate }, { x: 0, y: 0 }, 45);
  assert.equal(segment.end.x, 0);
  assert.equal(segment.end.y, 2 * Math.SQRT1_2 * coordinate);
});
