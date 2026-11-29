import { strict as assert } from "node:assert";
import test from "node:test";
import { breakGeometry, projectBreakPoint } from "../src/break.ts";
import { History } from "../src/cad.ts";
import { polylineSegments } from "../src/polyline.ts";

const p = (x: number, y: number) => ({ x, y });
const v = (x: number, y: number, bulge = 0) => ({ point: p(x, y), bulge });
const line = { kind: "line" as const, start: p(0, 0), end: p(10, 0) };

test("Break projects to finite endpoints, keeps path order, and removes a full gap as a real edit", () => {
  const history = new History();
  history.execute({ type: "add", entity: { ...line, id: "source", layerId: "0" } });
  const original = history.document;
  const result = history.breakEntity("source", p(8, -2), p(2, 1), () => "suffix");
  assert.deepEqual(result, { changed: true, pieceIds: ["source", "suffix"], projectedPoints: [p(8, 0), p(2, 0)] });
  assert.deepEqual(history.document.entities, [
    { ...line, end: p(2, 0), id: "source", layerId: "0" },
    { ...line, start: p(8, 0), id: "suffix", layerId: "0" },
  ]);
  assert.ok(history.undo());
  assert.equal(history.document, original);
  assert.equal(history.breakEntity("source", p(-2, 10), undefined, () => assert.fail()).changed, false);
  assert.ok(history.canRedo);
  assert.throws(() => history.breakEntity("source", p(5, 1), undefined, () => "source"), /Duplicate entity ID/);
  assert.equal(history.document, original);
  assert.ok(history.canRedo);
  assert.deepEqual(history.breakEntity("source", p(-2, 1), p(12, 1), () => assert.fail()).pieceIds, []);
  assert.deepEqual(history.document.entities, []);
});

test("finite ARC endpoints clamp and a circle keeps the complement of the CCW gap", () => {
  const arc = { kind: "arc" as const, center: p(0, 0), radius: 5, startAngle: 0, sweepAngle: 90 };
  assert.deepEqual(projectBreakPoint(arc, p(-10, 0)), p(0, 5));
  assert.throws(() => projectBreakPoint(arc, p(-10, -10)), /nearest break point is ambiguous/);
  const circle = { kind: "circle" as const, center: p(0, 0), radius: 5 };
  assert.deepEqual(breakGeometry(circle, p(0, 9), p(8, 0)).pieces, [arc]);
  assert.throws(() => breakGeometry(circle, p(8, 0), p(5, 0)), /two different projected points/);
  assert.throws(() => breakGeometry(circle, p(8, 0)), /requires an open/);
});

test("closed polyline gap retains the directed complement across its seam", () => {
  const shape = { kind: "polyline" as const, closed: true, vertices: [v(0, 0), v(10, 0), v(10, 10), v(0, 10)] };
  const result = breakGeometry(shape, p(-1, 5), p(5, -1));
  assert.deepEqual(result.pieces, [{ kind: "polyline", closed: false, vertices: [v(5, 0), v(10, 0), v(10, 10), v(0, 10), v(0, 5)] }]);
  assert.throws(() => breakGeometry(shape, p(-1, -1), p(0, 0)), /two different projected points/);
});

test("adjacent vertices canonicalize, but repeated or crossing stations remain ambiguous", () => {
  const shape = { kind: "polyline" as const, closed: false, vertices: [v(0, 0), v(10, 0), v(10, 10, 2)] };
  assert.deepEqual(breakGeometry(shape, p(10, 0)).pieces, [
    { ...shape, vertices: [v(0, 0), v(10, 0)] },
    { ...shape, vertices: [v(10, 0), v(10, 10, 2)] },
  ]);
  const crossing = { ...shape, vertices: [v(0, 0), v(10, 10), v(0, 10), v(10, 0)] };
  assert.throws(() => projectBreakPoint(crossing, p(5, 5)), /ambiguous/);
  const repeated = { ...shape, vertices: [v(0, 0), v(10, 0), v(10, 10), v(10, 0), v(20, 0)] };
  assert.throws(() => projectBreakPoint(repeated, p(10, 0)), /ambiguous/);
});

test("bulged Break uses the chord-relative curve even when standalone conversion is unavailable", () => {
  for (const bulge of [1e-8, -1e-8, 2, -2]) {
    const shape = { kind: "polyline" as const, closed: false, vertices: [v(0, 0, bulge), v(10, 0, 3)] };
    const [original] = polylineSegments(shape);
    assert.equal(original.kind, "arc");
    const result = breakGeometry(shape, original.midpoint);
    assert.equal(result.pieces.length, 2);
    for (const [index, piece] of result.pieces.entries()) {
      assert.equal(piece.kind, "polyline");
      assert.equal(piece.vertices.at(-1)?.bulge, index === 0 ? 0 : 3);
      const [segment] = polylineSegments(piece);
      assert.equal(segment.kind, "arc");
      assert.equal(Math.sign(segment.bulge), Math.sign(bulge));
      assert.ok(Math.abs(segment.arc.radius / original.arc.radius - 1) < 1e-10);
    }
    assert.deepEqual(result.projectedPoints, [original.midpoint]);
  }
});

test("wide Break retains the exact station for distant oblique projections and extreme segment ratios", () => {
  const oblique = {
    kind: "polyline" as const, closed: false,
    vertices: [{ ...v(0, 0), width: { start: 2, end: 6 } }, v(3, 4)],
  };
  const distant = breakGeometry(oblique, p(4e15, -3e15 + 2));
  assert.deepEqual(distant.projectedPoints, [p(.96, 1.28)]);
  const prefix = distant.pieces[0];
  assert.equal(prefix.kind, "polyline");
  assert.deepEqual(prefix.vertices[0].width, { start: 2, end: 3.28 });

  for (const reverse of [false, true]) {
    const history = new History();
    history.execute({ type: "add", entity: {
      kind: "polyline", closed: false, id: "extreme", layerId: "0",
      vertices: reverse
        ? [{ ...v(1e308, 0), width: { start: 1e308, end: 0 } }, v(0, 0)]
        : [{ ...v(0, 0), width: { start: 0, end: 1e308 } }, v(1e308, 0)],
    } });
    const result = history.breakEntity("extreme", p(1e-308, 0), undefined, () => "suffix");
    assert.deepEqual(result.projectedPoints, [p(1e-308, 0)]);
    assert.deepEqual(result.pieceIds, ["extreme", "suffix"]);
    const [first, last] = history.document.entities;
    assert.equal(first.kind, "polyline");
    assert.equal(last.kind, "polyline");
    assert.equal(first.vertices[0].width?.end, 1e-308);
    assert.equal(last.vertices[0].width?.start, 1e-308);
  }
});

test("an unrepresentable positive cut width refuses before allocating an ID and preserves redo", () => {
  const history = new History();
  history.execute({ type: "add", entity: {
    kind: "polyline", closed: false, id: "tiny", layerId: "0",
    vertices: [{ ...v(0, 0), width: { start: 0, end: 4 * Number.MIN_VALUE } }, v(8, 0)],
  } });
  history.execute({ type: "rename", name: "Retained redo" });
  history.undo();
  const before = history.document;
  for (const cut of [.5, 3]) {
    assert.throws(() => history.breakEntity("tiny", p(cut, 0), undefined, () => assert.fail()), /Break cannot.*width/);
    assert.equal(history.document, before);
    assert.equal(history.canRedo, true);
  }
  assert.equal(history.breakEntity("tiny", p(4, 0), undefined, () => "exact").changed, true);
  const suffix = history.document.entities[1];
  assert.equal(suffix.kind, "polyline");
  assert.deepEqual(suffix.vertices[0].width, { start: 2 * Number.MIN_VALUE, end: 4 * Number.MIN_VALUE });
});

test("wide straight Break refuses a cut that would rotate the realized cap normal", () => {
  const x = 1e16;
  const width = Math.SQRT2 * 2 ** 34;
  const history = new History();
  history.execute({ type: "add", entity: {
    kind: "polyline", closed: false, id: "wide", layerId: "0",
    vertices: [{ ...v(x, 0), width: { start: width, end: width } }, v(x + 100, 100)],
  } });
  const before = history.document;
  assert.throws(() => history.breakEntity("wide", p(x, 1), undefined, () => assert.fail()), /retain the wide segment direction/);
  assert.equal(history.document, before);
  const working = history.breakEntity("wide", p(x + 50, 50), undefined, () => "suffix");
  assert.deepEqual(working.projectedPoints, [p(x + 50, 50)]);
  assert.deepEqual(working.pieceIds, ["wide", "suffix"]);
});
