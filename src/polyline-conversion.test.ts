import assert from "node:assert/strict";
import test from "node:test";
import { History } from "./cad.ts";
import { planPolylineConversion, polylineConversion } from "./polyline-conversion.ts";
import { createControlSpline } from "./spline.ts";

const point = (x: number, y = 0) => ({ x, y });

test("line approximation checks the rounding error at both original-domain endpoints", () => {
  const curve = createControlSpline([point(0), point(1), point(4)], 2, {
    weights: [1, 2, 1], knots: [-2, -1, 0, 1, 2, 3],
  });
  const loose = polylineConversion(curve, { tolerance: 1e-10 });
  assert.deepEqual(loose[0].vertices.map(v => v.point), [point(2 / 3), point(2)]);
  assert.throws(() => polylineConversion(curve, { tolerance: 1e-20 }), /coordinate precision/);
});

test("a nondyadic reversal has a covered turn vertex rather than a missing source interval", () => {
  const curve = createControlSpline([point(0), point(2), point(-1)], 2);
  for (const mode of ["line", "arc"] as const) {
    const result = planPolylineConversion(curve, { mode });
    const [shape] = result.polylines;
    const witness = result.intervals.find(interval => interval.kind === "vertex");
    assert.ok(witness?.kind === "vertex");
    assert.equal(shape.vertices[witness.vertexIndex].point.x, 0.8);
    assert.equal(shape.vertices[0].point.x, 0);
    assert.equal(shape.vertices.at(-1)!.point.x, -1);
    assert.ok(result.intervals.every(interval => interval.kind !== "constant"));
  }
});

test("circular conversion fits both sides of a general cubic inflection", () => {
  const curve = createControlSpline([point(0), point(2, 3), point(3, -3), point(5)], 3);
  const plan = planPolylineConversion(curve, { mode: "arc", precision: 0 });
  const vertices = plan.polylines[0].vertices;
  assert.ok(vertices.some(vertex => vertex.bulge > 0));
  assert.ok(vertices.some(vertex => vertex.bulge < 0));
  assert.equal(plan.intervals.filter(interval => interval.kind === "segment").length, vertices.length - 1);
});

test("conversion distinguishes connected full knots from gaps and commits all outputs atomically", () => {
  const knots = [0, 0, .5, .5, 1, 1];
  const first = point(0);
  const join = point(2);
  const end = point(4, 1);
  const smooth = createControlSpline([first, join, join, end], 1, { knots });
  assert.equal(polylineConversion(smooth).length, 1);
  const curve = createControlSpline([first, join, point(3), end], 1, { knots });
  const h = new History();
  h.execute({ type: "add", entity: { ...curve, id: "source", layerId: "0" } });
  const old = h.document;
  assert.throws(() => h.convertToPolyline("source", { source: "replace" }, () => "source"), /distinct/);
  assert.equal(h.document, old);
  assert.deepEqual(h.convertToPolyline("source", { source: "replace" }, () => "new"), { changed: true, ids: ["source", "new"] });
  assert.deepEqual(h.document.entities.map(item => item.kind), ["polyline", "polyline"]);
  const edited = h.document;
  h.undo();
  assert.equal(h.document, old);
  assert.throws(() => h.convertToPolyline("source", { precision: 100 }, () => "other"), /0 to 99/);
  assert.equal(h.document, old);
  h.redo();
  assert.equal(h.document, edited);
});

test("arc mode can certify near-straight legs on a heavily conditioned rational spline", () => {
  const curve = createControlSpline([point(1), point(1, 1), point(0, 1)], 2, { weights: [1e-150, 1e150, 1e-150] });
  const [shape] = polylineConversion(curve, { mode: "arc", tolerance: .001 });
  assert.deepEqual(shape.vertices.map(vertex => vertex.point), [point(1), point(1, 1), point(0, 1)]);
  assert.ok(shape.vertices.every(vertex => vertex.bulge === 0));
});
