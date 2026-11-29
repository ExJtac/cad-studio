import assert from "node:assert/strict";
import { test } from "node:test";
import { polylineArcByRadiusAngle } from "../src/polyline-draft.ts";

test("a finite local radius-angle arc can survive doubling an extreme radius", () => {
  const start = { x: 0, y: 0 };
  const radius = 1e308;
  const angle = 1e-306;
  assert.equal(2 * radius, Infinity);
  const arc = polylineArcByRadiusAngle(start, radius, angle, { x: 1, y: 0 });
  assert.equal(arc.start, start);
  assert.ok(Math.abs(arc.end.x - 1.7453292519943295) < 1e-15);
  assert.equal(arc.end.y, 0);
  assert.equal(arc.arc.radius, radius);
  assert.ok(arc.midpoint.y < 0);
});

test("a representable small chord component is preserved and a translated lost component is refused", () => {
  const start = { x: 0, y: 0 };
  const arc = polylineArcByRadiusAngle(start, 10, 180, { x: 2, y: 1e8 });
  assert.ok(Math.abs(arc.end.x - 4e-7) < 1e-20);
  assert.ok(Math.abs(arc.end.y - 20) < 1e-13);
  assert.throws(
    () => polylineArcByRadiusAngle({ x: 1e16, y: 0 }, 10, 180, { x: 1e16 + 2, y: 1e8 }),
    /precision/,
  );
});
