import assert from "node:assert/strict";
import test from "node:test";
import { History, type Point, type Shape } from "../src/cad.ts";
import { straightPolyline } from "../src/polyline.ts";
import { offsetGeometry, offsetRequestGeometry } from "../src/offset.ts";

const p = (x: number, y: number): Point => ({ x, y });
const line = (x: number, y: number, x2: number, y2: number) => ({ kind: "line", start: p(x, y), end: p(x2, y2) } as const);
const polyline = (pairs: readonly (readonly [number, number])[], closed: boolean) =>
  straightPolyline(pairs.map(([x, y]) => p(x, y)), closed);
function singleOffset(...args: Parameters<typeof offsetGeometry>) {
  const shapes = offsetGeometry(...args);
  assert.equal(shapes.length, 1);
  return shapes[0];
}
const square = polyline([[0, 0], [10, 0], [10, 10], [0, 10]], true);

test("analytic OFFSET retains direction or angles and distinguishes exact and near radial side picks", () => {
  for (const s of [1, 1e-10]) {
    assert.deepEqual(singleOffset(line(0, 0, 10 * s, 0), 2 * s, p(1 * s, 50 * s)), line(0, 2 * s, 10 * s, 2 * s));
    assert.deepEqual(singleOffset(line(10 * s, 0, 0, 0), 2 * s, p(1 * s, 50 * s)), line(10 * s, 2 * s, 0, 2 * s));
  }
  const circle = { kind: "circle", center: p(0, 0), radius: 1 } as const;
  assert.equal((singleOffset(circle, 0.5, p(0, 0)) as typeof circle).radius, 0.5);
  assert.equal((singleOffset(circle, 0.5, p(1, 1e-8)) as typeof circle).radius, 1.5);
  assert.throws(() => singleOffset(circle, 0.5, p(1, 0)), /inside or outside/);
  assert.throws(() => singleOffset(circle, 1, p(0, 0)), /collapse/);
  const arc = { kind: "arc", center: p(1, 2), radius: 4, startAngle: 350, sweepAngle: 40 } as const;
  assert.deepEqual(singleOffset(arc, 2, p(20, 1)), { ...arc, radius: 6 });
  assert.deepEqual(singleOffset(arc, 2, p(1, 2)), { ...arc, radius: 2 });
  assert.throws(() => singleOffset(line(0, 0, 5, 0), 2, p(-3, 0)), /Pick a side away/);
  assert.throws(() => singleOffset(line(0, 0, 5, 0), 0, p(0, 1)), /positive/);
});

test("open and closed polylines get one directional mitered path with preserved closure and order", () => {
  const open = polyline([[0, 0], [10, 0], [10, 10]], false);
  assert.deepEqual(singleOffset(open, 2, p(4, 3)), polyline([[0, 2], [8, 2], [8, 10]], false));
  assert.deepEqual(singleOffset(open, 2, p(4, -3)), polyline([[0, -2], [12, -2], [12, 10]], false));
  assert.deepEqual(singleOffset(square, 2, p(5, 5)), polyline([[2, 2], [8, 2], [8, 8], [2, 8]], true));
  assert.deepEqual(singleOffset(square, 2, p(10, 11)), polyline([[-2, -2], [12, -2], [12, 12], [-2, 12]], true));
  const reversed = { ...square, vertices: [...square.vertices].reverse() };
  assert.deepEqual(singleOffset(reversed, 2, p(5, 5)), polyline([[2, 8], [8, 8], [8, 2], [2, 2]], true));
  const collinear = polyline([[0, 0], [5, 0], [10, 0]], false);
  assert.deepEqual(singleOffset(collinear, 2, p(2, 10)), polyline([[0, 2], [5, 2], [10, 2]], false));
});

test("polyline offsets report empty collapse and reject genuinely ambiguous sides and reversing sharp corners", () => {
  assert.deepEqual(offsetGeometry(square, 6, p(5, 5)), []);
  assert.throws(() => singleOffset(square, 1, p(5, 0)), /away from the polyline boundary/);
  const selfCrossing = polyline([[0, 0], [10, 10], [0, 10], [10, 0]], true);
  assert.ok(offsetGeometry(selfCrossing, 1, p(4, 2)).length > 1);
  const reversal = polyline([[0, 0], [10, 0], [8, 0], [8, 2]], false);
  assert.throws(() => singleOffset(reversal, 1, p(4, 2)), /reversing/);
  const conflicting = polyline([[0, 0], [10, 0], [10, 5], [-2, 5], [-2, 2], [8, 2]], false);
  assert.throws(() => singleOffset(conflicting, 0.25, p(3, 1)), /side is ambiguous/);
});

test("OFFSET allocates one native identity on the source layer and preserves undo/redo and failed state", () => {
  const history = new History();
  const source = { ...square, id: "source", layerId: "0" };
  history.execute({ type: "add", entity: source });
  const prior = history.document;
  history.execute({ type: "offset", targetId: source.id, newIds: ["copy"], distance: 2, side: p(5, 5) });
  assert.deepEqual(history.document.entities[0], source);
  assert.deepEqual(history.document.entities[1], { ...polyline([[2, 2], [8, 2], [8, 8], [2, 8]], true), id: "copy", layerId: "0" });
  const result = history.document;
  assert.equal(history.undo(), true);
  assert.equal(history.document, prior);
  assert.throws(() => history.execute({ type: "offset", targetId: source.id, newIds: [source.id], distance: 2, side: p(0, -2) }), /Duplicate entity ID/);
  assert.equal(history.execute({ type: "offset", targetId: source.id, newIds: [], distance: 6, side: p(5, 5) }), false);
  assert.equal(history.document, prior);
  assert.equal(history.redo(), true);
  assert.equal(history.document, result);
  history.execute({ type: "put-layer", layer: { ...history.document.layers[0], locked: true } });
  assert.throws(() => history.execute({ type: "offset", targetId: source.id, newIds: ["blocked"], distance: 1, side: p(3, 3) }), /unlocked/);

  const text: Shape = { kind: "text", position: p(0, 0), height: 1, rotation: 0, text: "A", handedness: 1, fontId: "noto-sans-regular-5.3.0" };
  assert.throws(() => singleOffset(text, 1, p(3, 3)), /supports lines, circles, arcs/);
});

test("OFFSET rejects materially rounded normal distance or radius while accepting representable controls", () => {
  const large = 1e16;
  const diagonal = line(large, large, large + 8, large + 8);
  assert.throws(() => singleOffset(diagonal, 2, p(large, large + 10)), /distance cannot be represented/);
  const result = singleOffset(line(0, 0, 8, 8), 2, p(0, 10));
  assert.ok(result.kind === "line" && Math.abs(Math.hypot(result.start.x, result.start.y) - 2) < 1e-12);
  assert.throws(() => singleOffset({ kind: "circle", center: p(0, 0), radius: large }, 3, p(2 * large, 0)), /distance cannot be represented/);
  assert.deepEqual(singleOffset({ kind: "circle", center: p(0, 0), radius: large }, 4, p(2 * large, 0)), {
    kind: "circle", center: p(0, 0), radius: large + 4,
  });
  assert.deepEqual(singleOffset(line(1000, 1000, 1005, 1000), 0.001, p(1002, 1001)), line(1000, 1000.001, 1005, 1000.001));
  assert.deepEqual(singleOffset(line(large, large, large + 8, large), 4, p(large + 4, large + 32)),
    line(large, large + 4, large + 8, large + 4));
});

const neck = polyline([
  [0, 0], [4, 0], [4, 1.5], [8, 1.5], [8, 0], [12, 0],
  [12, 4], [8, 4], [8, 2.5], [4, 2.5], [4, 4], [0, 4],
], true);

test("Offset splits a neck at its true width, without a fuzzy disappearance band", () => {
  for (const gapMode of [0, 1, 2] as const) {
    assert.equal(offsetGeometry(neck, .5 - 1e-9, p(1, 1), gapMode).length, 1);
    assert.throws(() => offsetGeometry(neck, .49999999999999994, p(1, 1), gapMode), /indistinguishable/);
    for (const distance of [.5, .5 + 1e-9]) {
      const result = offsetGeometry(neck, distance, p(1, 1), gapMode);
      assert.equal(result.length, 2);
      for (const shape of result) assert.ok(shape.kind === "polyline" && shape.closed);
    }
  }
});

test("multi-contour Offset commits all IDs together and an empty result leaves redo intact", () => {
  const history = new History();
  history.execute({ type: "add-many", entities: [
    { ...neck, id: "neck", layerId: "0" }, { ...square, id: "square", layerId: "0" },
  ] });
  const prior = history.document;
  const ids = ["left", "right"];
  assert.deepEqual(history.offsetEntity("neck", .6, p(1, 1), () => ids.shift()!, 1), {
    changed: true, outputIds: ["left", "right"],
  });
  assert.deepEqual(history.document.entities.map(({ id }) => id), ["neck", "left", "right", "square"]);
  assert.equal(history.undo(), true);
  assert.equal(history.document, prior);
  assert.throws(() => history.offsetEntity("neck", .6, p(1, 1), () => "duplicate", 1), /Duplicate entity ID/);
  assert.deepEqual(history.offsetEntity("square", 5, p(3, 3), () => assert.fail()), { changed: false, outputIds: [] });
  assert.equal(history.document, prior);
  assert.equal(history.canRedo, true);
});

test("a rounded world midpoint does not assign a side to an on-curve Offset pick", () => {
  const arc = {
    kind: "polyline" as const, closed: false,
    vertices: [{ point: p(5, 0), bulge: Math.tan(Math.PI / 8) }, { point: p(0, 5), bulge: 0 }],
  };
  assert.throws(() => offsetGeometry(arc, 1, p(Math.sqrt(12.5), Math.sqrt(12.5))), /away from the polyline boundary/);
  assert.equal(offsetGeometry(arc, 1, p(3, 3)).length, 1);
  assert.equal(offsetGeometry(arc, 1, p(4, 4)).length, 1);
});

test("inward miter retains every edge of an ordinary convex 32-gon", () => {
  const source = polyline(Array.from({ length: 32 }, (_, index) => {
    const angle = 2 * Math.PI * index / 32;
    return [100 * Math.cos(angle), 100 * Math.sin(angle)];
  }), true);
  const result = singleOffset(source, 1, p(0, 0));
  assert.ok(result.kind === "polyline" && result.closed);
  assert.equal(result.vertices.length, source.vertices.length);
});

test("diagonal round neck splits without retracing gap segments", () => {
  const source = polyline([[0, 0], [12, 0], [12, 10], [22, 10], [22, 22], [10, 22], [10, 12], [0, 12]], true);
  for (const [distance, count] of [[Math.SQRT2 - 1e-9, 1], [Math.SQRT2, 2], [Math.SQRT2 + 1e-9, 2]]) {
    const result = offsetGeometry(source, distance, p(3, 3), 1);
    assert.equal(result.length, count);
    for (const contour of result) {
      assert.ok(contour.kind === "polyline" && contour.closed);
      assert.equal(new Set(contour.vertices.map(({ point }) => `${point.x},${point.y}`)).size, contour.vertices.length);
      assert.ok(contour.vertices.some(({ bulge }) => bulge !== 0));
    }
  }
});

test("near reversal validates the extended miter against both original carriers", () => {
  const open = (delta: number) => polyline([[3, 5], [13, 9], [3, 5 + delta]], false);
  assert.equal(offsetGeometry(open(1e-6), 1, p(8, 5)).length, 1);
  for (const delta of [1e-8, 1e-10]) {
    assert.throws(() => offsetGeometry(open(delta), 1, p(8, 5)), /distance cannot be represented/);
  }
});

test("Through resolves the finite support of an asymmetric sharp corner", () => {
  const source = polyline([[0, 0], [10, 0], [10, 10]], false);
  const result = offsetRequestGeometry(source, { kind: "through", point: p(13, -2) });
  assert.deepEqual(result, [polyline([[0, -3], [13, -3], [13, 10]], false)]);
});

test("Through distinguishes an oblique arc endpoint from a point beyond a cardinal endpoint", () => {
  const center = p(1.25, 3.75);
  const angle = 313 * Math.PI / 180;
  const arc = { kind: "arc", center, radius: 10, startAngle: 313, sweepAngle: 270 } as const;
  const point = p(center.x + 12 * Math.cos(angle), center.y + 12 * Math.sin(angle));
  const result = offsetRequestGeometry(arc, { kind: "through", point });
  assert.equal(result.length, 1);
  assert.equal(result[0].kind, "arc");
  if (result[0].kind === "arc") assert.ok(Math.abs(result[0].radius - 12) <= 2e-15);

  const quadrant = { ...arc, center: p(0, 0), startAngle: 0, sweepAngle: 90 };
  assert.throws(() => offsetRequestGeometry(quadrant, { kind: "through", point: p(12, -1e-30) }), /finite offset/);
  assert.deepEqual(offsetRequestGeometry(quadrant, { kind: "through", point: p(12, 0) }),
    [{ ...quadrant, radius: 12 }]);
});

test("Through coalesces two source corners at an exact round neck contact", () => {
  const source = polyline([[0, 0], [13, 0], [13, 8], [23, 8], [23, 22], [10, 22], [10, 12], [0, 12]], true);
  const point = p(11.5, 10);
  const result = offsetRequestGeometry(source, { kind: "through", point }, 1);
  assert.equal(result.length, 1);
  const contour = result[0];
  assert.ok(contour.kind === "polyline" && contour.closed);
  assert.equal(contour.vertices.filter(vertex => vertex.point.x === point.x && vertex.point.y === point.y).length, 2);
  assert.equal(contour.vertices.filter(vertex => vertex.bulge !== 0).length, 4);

  for (const [distance, count] of [[2.499999999, 1], [2.500000001, 2]]) {
    assert.equal(offsetRequestGeometry(source, { kind: "through", point: p(distance, 4) }, 1).length, count);
  }
});
