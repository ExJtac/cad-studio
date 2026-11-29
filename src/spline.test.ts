import assert from "node:assert/strict";
import test from "node:test";
import { createControlSpline, splineJet, splinePoint, svgSplinePath } from "./spline.ts";

test("original wide knots and common large weights do not overflow a finite evaluated spline", () => {
  const shape = createControlSpline([{ x: 1e308, y: 0 }, { x: 0, y: 1 }], 1, {
    knots: [-1e308, -1e308, 1e308, 1e308], weights: [2, 2],
  });
  assert.deepEqual(splinePoint(shape, 0), { x: 5e307, y: 0.5 });
});

test("knot jumps keep both one-sided positions and project as separate strokes", () => {
  const shape = createControlSpline([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 }], 1, {
    knots: [0, 0, 0.5, 0.5, 1, 1],
  });
  assert.deepEqual(splinePoint(shape, 0.5, "left"), { x: 1, y: 0 });
  assert.deepEqual(splinePoint(shape, 0.5), { x: 3, y: 0 });
  assert.equal(svgSplinePath(shape, point => point, 0.02), "M 0 0 L 1 0 M 3 0 L 4 0");
});

test("original knot derivatives retain local directions after large translation", () => {
  const control = [{ x: 0, y: 0 }, { x: 2, y: 3 }, { x: 8, y: -2 }, { x: 10, y: 1 }];
  const options = { weights: [1, 2, 3, 4] };
  const nominal = splineJet(createControlSpline(control, 3, options), 0.625);
  const shifted = splineJet(createControlSpline(control.map(p => ({ ...p, x: p.x + 1e16 })), 3, options), 0.625);
  assert.deepEqual(shifted.first, nominal.first);
  assert.deepEqual(shifted.second, nominal.second);
});
