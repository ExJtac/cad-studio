import assert from "node:assert/strict";
import { test } from "node:test";
import { arcConstruction } from "../src/arc-construction.ts";
import { arcEndpoints } from "../src/geometry.ts";

test("a strictly fitting chord can use native 180 degrees when the two angular choices round together", () => {
  const center = { x: 0, y: 0 };
  // The exact squared start radius is 25 + y², although its rounded
  // radius is 5. Both signed branches survive native realization.
  const start = { x: -5, y: -4.44e-16 };
  for (const chord of [-10, 10]) {
    const result = arcConstruction({ kind: "chord", center, start, chord });
    assert.equal(result.arc.radius, 5);
    assert.equal(result.arc.sweepAngle, 180);
    const [a, b] = arcEndpoints(result.arc);
    assert.deepEqual(a, { x: -5, y: 0 });
    assert.deepEqual(b, { x: 5, y: 0 });
  }
  assert.throws(() => arcConstruction({ kind: "chord", center, start, chord: 10.000000000000002 }), /longer than the arc diameter/);
});
