import assert from "node:assert/strict";
import test from "node:test";
import { History, type Point, type Shape } from "../src/cad.ts";
import { straightPolyline } from "../src/polyline.ts";
import { offsetGeometry } from "../src/offset.ts";

const p = (x: number, y: number): Point => ({ x, y });
const line = (x: number, y: number, x2: number, y2: number) => ({ kind: "line", start: p(x, y), end: p(x2, y2) } as const);
const polyline = (pairs: readonly (readonly [number, number])[], closed: boolean) =>
  straightPolyline(pairs.map(([x, y]) => p(x, y)), closed);
const square = polyline([[0, 0], [10, 0], [10, 10], [0, 10]], true);

test("analytic OFFSET retains direction or angles and distinguishes exact and near radial side picks", () => {
  for (const s of [1, 1e-10]) {
    assert.deepEqual(offsetGeometry(line(0, 0, 10 * s, 0), 2 * s, p(1 * s, 50 * s)), line(0, 2 * s, 10 * s, 2 * s));
    assert.deepEqual(offsetGeometry(line(10 * s, 0, 0, 0), 2 * s, p(1 * s, 50 * s)), line(10 * s, 2 * s, 0, 2 * s));
  }
  const circle = { kind: "circle", center: p(0, 0), radius: 1 } as const;
  assert.equal((offsetGeometry(circle, 0.5, p(0, 0)) as typeof circle).radius, 0.5);
  assert.equal((offsetGeometry(circle, 0.5, p(1, 1e-8)) as typeof circle).radius, 1.5);
  assert.throws(() => offsetGeometry(circle, 0.5, p(1, 0)), /inside or outside/);
  assert.throws(() => offsetGeometry(circle, 1, p(0, 0)), /collapse/);
  const arc = { kind: "arc", center: p(1, 2), radius: 4, startAngle: 350, sweepAngle: 40 } as const;
  assert.deepEqual(offsetGeometry(arc, 2, p(20, 1)), { ...arc, radius: 6 });
  assert.deepEqual(offsetGeometry(arc, 2, p(1, 2)), { ...arc, radius: 2 });
  assert.throws(() => offsetGeometry(line(0, 0, 5, 0), 2, p(-3, 0)), /Pick a side away/);
  assert.throws(() => offsetGeometry(line(0, 0, 5, 0), 0, p(0, 1)), /positive/);
});

test("open and closed polylines get one directional mitered path with preserved closure and order", () => {
  const open = polyline([[0, 0], [10, 0], [10, 10]], false);
  assert.deepEqual(offsetGeometry(open, 2, p(4, 3)), polyline([[0, 2], [8, 2], [8, 10]], false));
  assert.deepEqual(offsetGeometry(open, 2, p(4, -3)), polyline([[0, -2], [12, -2], [12, 10]], false));
  assert.deepEqual(offsetGeometry(square, 2, p(5, 5)), polyline([[2, 2], [8, 2], [8, 8], [2, 8]], true));
  assert.deepEqual(offsetGeometry(square, 2, p(10, 11)), polyline([[-2, -2], [12, -2], [12, 12], [-2, 12]], true));
  const reversed = { ...square, vertices: [...square.vertices].reverse() };
  assert.deepEqual(offsetGeometry(reversed, 2, p(5, 5)), polyline([[2, 8], [8, 8], [8, 2], [2, 2]], true));
  const collinear = polyline([[0, 0], [5, 0], [10, 0]], false);
  assert.deepEqual(offsetGeometry(collinear, 2, p(2, 10)), polyline([[0, 2], [5, 2], [10, 2]], false));
});

test("polyline offsets reject ambiguous sides, original overlaps and topology-changing distance", () => {
  assert.throws(() => offsetGeometry(square, 6, p(5, 5)), /collapse|reverse/);
  assert.throws(() => offsetGeometry(square, 1, p(5, 0)), /away from the polyline boundary/);
  const selfCrossing = polyline([[0, 0], [10, 10], [0, 10], [10, 0]], true);
  assert.throws(() => offsetGeometry(selfCrossing, 1, p(4, 2)), /crosses or touches itself/);
  const reversal = polyline([[0, 0], [10, 0], [8, 0], [8, 2]], false);
  assert.throws(() => offsetGeometry(reversal, 1, p(4, 2)), /reversing/);
  const conflicting = polyline([[0, 0], [10, 0], [10, 5], [-2, 5], [-2, 2], [8, 2]], false);
  assert.throws(() => offsetGeometry(conflicting, 0.25, p(3, 1)), /side is ambiguous/);
});

test("OFFSET allocates one native identity on the source layer and preserves undo/redo and failed state", () => {
  const history = new History();
  const source = { ...square, id: "source", layerId: "0" };
  history.execute({ type: "add", entity: source });
  const prior = history.document;
  history.execute({ type: "offset", targetId: source.id, newId: "copy", distance: 2, side: p(5, 5) });
  assert.deepEqual(history.document.entities[0], source);
  assert.deepEqual(history.document.entities[1], { ...polyline([[2, 2], [8, 2], [8, 8], [2, 8]], true), id: "copy", layerId: "0" });
  const result = history.document;
  assert.equal(history.undo(), true);
  assert.equal(history.document, prior);
  assert.throws(() => history.execute({ type: "offset", targetId: source.id, newId: source.id, distance: 2, side: p(0, -2) }), /Duplicate entity ID/);
  assert.throws(() => history.execute({ type: "offset", targetId: source.id, newId: "blocked", distance: 6, side: p(5, 5) }), /collapse|reverse/);
  assert.equal(history.document, prior);
  assert.equal(history.redo(), true);
  assert.equal(history.document, result);
  history.execute({ type: "put-layer", layer: { ...history.document.layers[0], locked: true } });
  assert.throws(() => history.execute({ type: "offset", targetId: source.id, newId: "blocked", distance: 1, side: p(3, 3) }), /unlocked/);

  const text: Shape = { kind: "text", position: p(0, 0), height: 1, rotation: 0, text: "A", handedness: 1, fontId: "noto-sans-regular-5.3.0" };
  assert.throws(() => offsetGeometry(text, 1, p(3, 3)), /supports lines, circles, arcs/);
});

test("OFFSET rejects materially rounded normal distance or radius while accepting representable controls", () => {
  const large = 1e16;
  const diagonal = line(large, large, large + 8, large + 8);
  assert.throws(() => offsetGeometry(diagonal, 2, p(large, large + 10)), /distance cannot be represented/);
  const result = offsetGeometry(line(0, 0, 8, 8), 2, p(0, 10));
  assert.ok(result.kind === "line" && Math.abs(Math.hypot(result.start.x, result.start.y) - 2) < 1e-12);
  assert.throws(() => offsetGeometry({ kind: "circle", center: p(0, 0), radius: large }, 3, p(2 * large, 0)), /distance cannot be represented/);
  assert.deepEqual(offsetGeometry({ kind: "circle", center: p(0, 0), radius: large }, 4, p(2 * large, 0)), {
    kind: "circle", center: p(0, 0), radius: large + 4,
  });
  assert.deepEqual(offsetGeometry(line(1000, 1000, 1005, 1000), 0.001, p(1002, 1001)), line(1000, 1000.001, 1005, 1000.001));
  assert.deepEqual(offsetGeometry(line(large, large, large + 8, large), 4, p(large + 4, large + 32)),
    line(large, large + 4, large + 8, large + 4));
});
