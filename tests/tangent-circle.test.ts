import assert from "node:assert/strict";
import { test } from "node:test";
import type { TangentCircleSource } from "../src/tangent-circle.ts";
import { tangentCircle } from "../src/tangent-circle.ts";
import { threeTangentCircle } from "../src/three-tangent-circle.ts";

test("a distant unrepresentable tangency branch can lose but cannot be replaced if closest", () => {
  const horizontal: TangentCircleSource = {
    kind: "line", start: { x: -1, y: 0 }, end: { x: 1, y: 0 },
  };
  const sloped: TangentCircleSource = {
    kind: "line", start: { x: 0, y: 4 }, end: { x: 1e16, y: 7 },
  };

  const near = tangentCircle(
    { source: horizontal, pick: { x: 0, y: 0 } },
    { source: sloped, pick: { x: 0, y: 4 } },
    2,
  );
  assert.ok(Math.abs(near.circle.center.x) < 1e-14);
  assert.equal(near.circle.center.y, 2);
  assert.equal(near.circle.radius, 2);

  // Near the supporting-line crossing, the preferred center's longitudinal
  // component falls between representable coordinates by much more than R·2^-27.
  const x = -4e16 / 3;
  assert.throws(() => tangentCircle(
    { source: horizontal, pick: { x, y: 0 } },
    { source: sloped, pick: { x, y: 1 } },
    2,
  ), /available coordinate precision.*move the geometry nearer the origin/i);
});

test("a radius fixed by parallel lines cannot erase tangency against a much smaller support", () => {
  const x = 1e16;
  const r = 1e9;
  const parallelLine = (y: number) => ({
    source: { kind: "line" as const, start: { x: 0, y }, end: { x: 10, y } },
    pick: { x: x - r - 2, y },
  });
  const smallCircle = (y: number) => ({
    source: { kind: "circle" as const, center: { x, y }, radius: 2 },
    pick: { x: x - 2, y },
  });
  const aligned = threeTangentCircle(parallelLine(-r), parallelLine(r), smallCircle(0));
  assert.deepEqual(aligned.circle.center, { x: x - r - 2, y: 0 });
  assert.equal(aligned.circle.radius, r);
  assert.throws(() => threeTangentCircle(parallelLine(-r), parallelLine(r), smallCircle(3000)), /available coordinate precision/);
});
