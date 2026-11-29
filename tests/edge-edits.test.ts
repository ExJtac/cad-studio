import assert from "node:assert/strict";
import test from "node:test";
import { History, type Point, type Shape } from "../src/cad.ts";
import { canonicalPolylineArc, polylineSegments, straightPolyline } from "../src/polyline.ts";
import { chooseExtendEndpoint, extendGeometry, trimGeometry } from "../src/edge-edits.ts";

const p = (x: number, y: number): Point => ({ x, y });
const line = (x: number, y: number, x2: number, y2: number) => ({ kind: "line", start: p(x, y), end: p(x2, y2) } as const);
const circle = (x: number, y: number, radius: number) => ({ kind: "circle", center: p(x, y), radius } as const);
const arc = (startAngle: number, sweepAngle: number, radius = 5) => ({ kind: "arc", center: p(0, 0), radius, startAngle, sweepAngle } as const);

test("middle TRIM leaves the outside pieces and finite boundaries do not extrapolate", () => {
  for (const scale of [1, 1e-8, 1e100]) {
    const target = line(0, 0, 10 * scale, 0);
    const a = line(3 * scale, -scale, 3 * scale, scale);
    const b = line(7 * scale, -scale, 7 * scale, scale);
    const disjoint = line(20 * scale, 0, 30 * scale, 0);
    const pieces = trimGeometry(target, [disjoint, b, a], p(5 * scale, 0));
    assert.deepEqual(pieces, [line(0, 0, 3 * scale, 0), line(7 * scale, 0, 10 * scale, 0)]);
    assert.throws(() => trimGeometry(target, [a], p(3 * scale, 0)), /pick is on a cutting boundary/i);
    assert.throws(() => trimGeometry(target, [line(3 * scale, scale, 3 * scale, 2 * scale)], p(5 * scale, 0)), /do not cut/);
    assert.throws(() => trimGeometry(target, [line(8 * scale, 0, 12 * scale, 0)], p(5 * scale, 0)), /Coincident.*overlap/);
  }
  const closed: Shape = straightPolyline([p(2, -1), p(8, -1), p(8, 1), p(2, 1)], true);
  assert.deepEqual(trimGeometry(line(0, 0, 10, 0), [closed], p(5, 0)), [line(0, 0, 2, 0), line(8, 0, 10, 0)]);
  assert.throws(() => trimGeometry(line(-2, 0, 2, 0), [line(0, 1, 1, 1 + Number.EPSILON)], p(0, 0)), /near-parallel/);
});

test("line and circle tangency distinguishes exact touch, two roots and a representably positive gap", () => {
  const boundary = circle(0, 0, 1);
  assert.deepEqual(trimGeometry(line(-2, 1, 2, 1), [boundary], p(-1, 1)), [line(0, 1, 2, 1)]);
  const gap = 1.000000000000001;
  assert.throws(() => trimGeometry(line(-2, gap, 2, gap), [boundary], p(-1, gap)), /do not cut/);
  const inside = 0.999999999999999;
  assert.equal(trimGeometry(line(-2, inside, 2, inside), [boundary], p(0, inside)).length, 2);
  assert.deepEqual(trimGeometry(line(-1, 7, 7, 1), [circle(0, 0, 5)], p(0, 6.25)), [line(3, 4, 7, 1)]);
  const touchingArc = arc(270, 180, 1);
  assert.throws(() => trimGeometry(touchingArc, [circle(2, 1e-8, 1)], p(1, -1)), /do not cut/);
  assert.deepEqual(trimGeometry(touchingArc, [circle(2, 0, 1)], p(1, -1)), [arc(0, 90, 1)]);
});

test("circular TRIM uses directed angular intervals, retains wraps and validates co-supported boundaries", () => {
  const target = circle(0, 0, 5);
  assert.deepEqual(trimGeometry(target, [line(0, -6, 0, 6)], p(5, 0)), [arc(90, 180)]);
  assert.deepEqual(trimGeometry(target, [line(0, -6, 0, 6)], p(-5, 0)), [arc(270, 180)]);
  assert.throws(() => trimGeometry(target, [line(-6, 5, 6, 5)], p(5, 0)), /two distinct/);
  assert.throws(() => trimGeometry(target, [circle(0, 0, 5)], p(5, 0)), /Coincident/);
  assert.deepEqual(trimGeometry(arc(270, 180), [arc(100, 80), line(0, 0, 10, 0)], p(2, -4)), [arc(0, 90)]);
});

test("EXTEND chooses nearest eligible forward hit and preserves line/arc type", () => {
  const vertical = (x: number) => line(x, -2, x, 2);
  const target = line(0, 0, 10, 0);
  assert.equal(chooseExtendEndpoint(target, p(9, 0)), "end");
  assert.throws(() => chooseExtendEndpoint(target, p(5, 0)), /equally close/);
  assert.deepEqual(extendGeometry(target, [vertical(18), vertical(12), vertical(8)], "end"), line(0, 0, 12, 0));
  assert.deepEqual(extendGeometry(target, [vertical(-18), vertical(-12), vertical(8)], "start"), line(-12, 0, 10, 0));
  assert.throws(() => extendGeometry(target, [vertical(10), vertical(8)], "end"), /No forward/);
  assert.deepEqual(extendGeometry(arc(350, 100), [line(0, 0, -10, 0), line(0, 0, 0, -10)], "end"), arc(350, 190));
  assert.deepEqual(extendGeometry(arc(350, 100), [line(0, 0, -10, 0), line(0, 0, 0, -10)], "start"), arc(270, 180));
  assert.throws(() => extendGeometry(circle(0, 0, 5), [vertical(10)], "end"), /lines or arcs/);
});

test("History owns target and boundary identity, splitting and rollback", () => {
  const history = new History();
  const crossing = { id: "cuts", name: "Cuts", color: "#115533", visible: true, locked: false };
  const target = { ...line(0, 0, 10, 0), id: "target", layerId: "0" };
  history.execute([
    { type: "put-layer", layer: crossing },
    { type: "add", entity: target },
    { type: "add", entity: { ...line(3, -2, 3, 2), id: "vertical-a", layerId: crossing.id } },
    { type: "add", entity: { ...line(7, -2, 7, 2), id: "vertical-b", layerId: crossing.id } },
    { type: "put-layer", layer: { ...crossing, locked: true } },
  ]);
  const initial = history.document;
  const cut = { type: "trim", targetId: target.id, boundaryIds: ["target", "vertical-a", "vertical-b"], pick: p(5, 0) } as const;
  assert.throws(() => history.execute(cut), /new entity ID/);
  assert.throws(() => history.execute({ ...cut, splitId: target.id }), /Duplicate entity ID/);
  assert.throws(() => history.execute({ ...cut, boundaryIds: [target.id] }), /other visible boundary/);
  assert.equal(history.document, initial);
  history.execute({ ...cut, splitId: "new piece" });
  assert.deepEqual(history.document.entities.slice(0, 2), [
    { ...line(0, 0, 3, 0), id: "target", layerId: "0" },
    { ...line(7, 0, 10, 0), id: "new piece", layerId: "0" },
  ]);
  assert.equal(history.undo(), true);
  assert.equal(history.document, initial);
  history.execute({ type: "put-layer", layer: { ...crossing, visible: false } });
  assert.throws(() => history.execute({ ...cut, splitId: "new piece" }), /hidden layer/);
});

test("polyline Trim deduplicates irrational cuts from equivalent line supports", () => {
  const target = {
    kind: "polyline" as const, closed: false,
    vertices: [{ point: p(-5, 0), bulge: 1, width: { start: 2, end: 6 } }, { point: p(5, 0), bulge: 0 }],
  };
  const first = line(-9, -2, 9, -2);
  const sameSupport = line(-5, -2, 9, -2);
  const expected = trimGeometry(target, [first], p(0, -5));
  assert.deepEqual(trimGeometry(target, [first, sameSupport], p(0, -5)), expected);
  assert.deepEqual(trimGeometry(target, [sameSupport, first], p(0, -5)), expected);
  const [left, right] = expected;
  assert.equal(left.kind, "polyline");
  assert.equal(right.kind, "polyline");
  assert.deepEqual(left.vertices.at(-1)?.point, p(-Math.sqrt(21), -2));
  assert.deepEqual(right.vertices[0].point, p(Math.sqrt(21), -2));
});

test("a pick on a curved cutting ray refuses without absorbing distinct neighboring picks", () => {
  const target = {
    kind: "polyline" as const, closed: false,
    vertices: [{ point: p(-5, 0), bulge: 1 }, { point: p(5, 0), bulge: 0 }],
  };
  const cutter = line(-9, -3, 9, -3);
  for (const onCut of [p(-4, -3), p(-8, -6)]) {
    assert.throws(() => trimGeometry(target, [cutter], onCut), /pick is on a cutting boundary/i);
  }
  assert.equal(trimGeometry(target, [cutter], p(-4, -3 - 1e-12)).length, 2);
  assert.equal(trimGeometry(target, [cutter], p(-4, -3 + 1e-12)).length, 1);
});

test("translated shallow polyline Trim keeps chord-relative geometry when standalone conversion fails", () => {
  const bulge = 2 ** -35;
  const target = {
    kind: "polyline" as const, closed: false,
    vertices: [{ point: p(-1, 1000), bulge, width: { start: 2, end: 4 } }, { point: p(1, 1000), bulge: 0 }],
  };
  const [source] = polylineSegments(target);
  assert.equal(source.kind, "arc");
  assert.throws(() => canonicalPolylineArc(source), /cannot preserve the polyline arc endpoints and curvature/);
  const [retained] = trimGeometry(target, [line(0, 999, 0, 1001)], p(1, 1000));
  assert.equal(retained.kind, "polyline");
  assert.deepEqual(retained.vertices, [
    { point: p(-1, 1000), bulge: bulge / 2, width: { start: 2, end: 3 } },
    { point: p(0, 1000 - bulge), bulge: 0 },
  ]);
});

test("curved Extend retains a distinct terminal point for an advance smaller than one sweep ULP", () => {
  const bulge = Math.tan(Math.PI / 8);
  const target = {
    kind: "polyline" as const, closed: false,
    vertices: [{ point: p(1, 0), bulge }, { point: p(0, 1), bulge: 2, width: { start: 3, end: 7 } }],
  };
  const x = -(2 ** -54);
  const result = extendGeometry(target, [line(x, .9, x, 1.1)], "end");
  assert.equal(result.kind, "polyline");
  assert.deepEqual(result.vertices, [target.vertices[0], { ...target.vertices[1], point: p(x, 1) }]);
});

test("curved Extend orders distinct radial cuts even when their encoded angles coincide", () => {
  const target = {
    kind: "polyline" as const, closed: false,
    vertices: [{ point: p(1, 0), bulge: Math.tan(Math.PI / 8) }, { point: p(0, 1), bulge: 0 }],
  };
  const near = .12500000000000003;
  const first = line(-1.1, near, -.9, near);
  const second = line(-.9, .125, -1.1, .125);
  for (const boundaries of [[first, second], [second, first]]) {
    const result = extendGeometry(target, boundaries, "end");
    assert.equal(result.kind, "polyline");
    assert.equal(result.vertices.at(-1)?.point.y, near);
  }
});

test("polyline Extend never converts a huge exact station to a binary64 parameter", () => {
  const history = new History();
  history.execute({ type: "add-many", entities: [{
    id: "wide", layerId: "0", kind: "polyline", closed: false,
    vertices: [
      { point: p(0, 0), bulge: 0, width: { start: 0, end: 1e-308 } },
      { point: p(1e-308, 0), bulge: .25, width: { start: 1, end: 2 } },
    ],
  }, { ...line(1e308, -2, 1e308, 2), id: "boundary", layerId: "0" }] });
  const source = history.document;
  assert.equal(history.execute({ type: "extend", targetId: "wide", boundaryIds: ["boundary"], endpoint: "end" }), true);
  const [wide] = history.document.entities;
  assert.equal(wide.kind, "polyline");
  assert.deepEqual(wide.vertices, [
    { point: p(0, 0), bulge: 0, width: { start: 0, end: 1e308 } },
    { point: p(1e308, 0), bulge: .25, width: { start: 1, end: 2 } },
  ]);
  history.undo();
  assert.equal(history.document, source);
});
