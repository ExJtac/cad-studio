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

test("a periodic source with an interior gap wraps the connected output through the true seam", () => {
  const points = [point(0), point(1), point(1, 1), point(0, 1)];
  const curve = createControlSpline(points, 1, { form: "periodic", knots: [0, 1, 1, 2, 3] });
  const result = planPolylineConversion(curve);
  assert.equal(result.polylines.length, 1);
  assert.equal(result.polylines[0].closed, false);
  assert.deepEqual(result.polylines[0].vertices.map(v => v.point), [points[2], points[3], points[0], points[1]]);
  assert.deepEqual(result.intervals.map(interval => interval.kind === "segment" && interval.segmentIndex), [2, 0, 1]);
});

test("prepared conversion commits its preview once and cannot cross history changes", () => {
  const history = new History();
  history.execute({ type: "add", entity: { kind: "line", start: point(0), end: point(3), id: "line", layerId: "0" } });
  const stale = history.preparePolylineConversion("line", { source: "keep" });
  history.execute({ type: "add", entity: { kind: "line", start: point(0), end: point(4), id: "sibling", layerId: "0" } });
  history.undo();
  assert.throws(() => stale.commit(() => assert.fail("stale preview allocated an ID")), /drawing changed/i);
  const prepared = history.preparePolylineConversion("line", { source: "replace" });
  assert.deepEqual(prepared.commit(() => assert.fail("replace must retain the first ID")), { changed: true, ids: ["line"] });
  assert.deepEqual(history.document.entities[0], { ...prepared.plan.polylines[0], id: "line", layerId: "0" });
  assert.throws(() => prepared.commit(() => assert.fail("used preview allocated an ID")), /drawing changed/i);
});

test("a constant source interval has native vertex coverage or refuses an isolated point", () => {
  const knots = [0, 0, .5, .5, 1, 1];
  const join = point(3, 4);
  const curve = createControlSpline([join, join, join, point(4, 5)], 1, { knots });
  const plan = planPolylineConversion(curve, { tolerance: .001 });
  const first = plan.intervals[0];
  assert.equal(first.kind, "constant");
  if (first.kind !== "segment") assert.deepEqual(plan.polylines[first.pathIndex].vertices[first.vertexIndex].point, join);
  const split = createControlSpline([join, join, point(0), point(1)], 1, { knots });
  assert.throws(() => planPolylineConversion(split, { tolerance: .001 }), /isolated constant spline component/);
  const periodic = createControlSpline([join, join, point(1, 1), point(0, 1)], 1, {
    form: "periodic", knots: [0, 1, 1, 2, 3],
  });
  const wrapped = planPolylineConversion(periodic);
  assert.equal(wrapped.polylines.length, 1);
  const wrappedConstant = wrapped.intervals[0];
  assert.equal(wrappedConstant.kind, "constant");
  if (wrappedConstant.kind !== "segment") {
    assert.equal(wrappedConstant.vertexIndex, wrapped.polylines[0].vertices.length - 1);
    assert.deepEqual(wrapped.polylines[0].vertices[wrappedConstant.vertexIndex].point, join);
  }

});
