import assert from "node:assert/strict";
import { test } from "node:test";
import { angleComponents } from "../src/angles.ts";
import { resolvePoint } from "../src/command-input.ts";

test("polar displacement retains both tiny signed directions across the angle seam", () => {
  for (const sign of [-1, 1]) {
    const point = resolvePoint(`1e20<${sign * 1e-20}`);
    assert.equal(point.x, 1e20);
    assert.ok(Math.abs(point.y - sign * Math.PI / 180) < 1e-17);
  }
  assert.equal(angleComponents(90 + 2 ** -46).x < 0, true);
  assert.equal(angleComponents(90 - 2 ** -46).x > 0, true);
  assert.deepEqual(angleComponents(-270), { x: 0, y: 1 });
  assert.deepEqual(angleComponents(-45), { x: Math.SQRT1_2, y: -Math.SQRT1_2 });
});
