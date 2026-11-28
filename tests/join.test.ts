import { strict as assert } from "node:assert";
import test from "node:test";
import { History, type Entity } from "../src/cad.ts";
import { canonicalPolylineArc, polylineSegments } from "../src/polyline.ts";

const p = (x: number, y: number) => ({ x, y });
const v = (x: number, y: number, bulge = 0) => ({ point: p(x, y), bulge });
const line = (id: string, start: ReturnType<typeof p>, end: ReturnType<typeof p>): Entity =>
  ({ kind: "line", id, layerId: "0", start, end });
const arc = (id: string, startAngle: number, sweepAngle: number): Entity =>
  ({ kind: "arc", id, layerId: "0", center: p(0, 0), radius: 10, startAngle, sweepAngle });
const path = (id: string, vertices: ReturnType<typeof v>[]) =>
  ({ kind: "polyline" as const, id, layerId: "0", closed: false, vertices });
function drawing(...entities: Entity[]) {
  const history = new History();
  history.execute({ type: "add-many", entities });
  return history;
}

test("line extends over gaps and keeps source orientation, exact support, and identity", () => {
  const history = drawing(line("source", p(2, 2), p(0, 0)), line("far", p(5, 5), p(7, 7)),
    line("other", p(-3, -3), p(-2, -2)), line("offset", p(3, 3 + Number.EPSILON * 2), p(4, 4)));
  const prior = history.document;
  const result = history.joinEntities("source", ["far", "other", "offset"]);
  assert.deepEqual(result.consumedIds, ["far", "other"]);
  assert.deepEqual(result.skipped.map(item => item.id), ["offset"]);
  assert.deepEqual(history.document.entities[0], line("source", p(7, 7), p(-3, -3)));
  assert.ok(history.undo());
  assert.equal(history.document, prior);
});

test("arc joins across zero from the source start but requires explicit Close for a circle", () => {
  const history = drawing(arc("source", 350, 15), arc("later", 10, 25), arc("across", 340, 20));
  const result = history.joinEntities("source", ["later", "across"]);
  assert.deepEqual(result.consumedIds, ["later"]);
  assert.match(result.skipped[0].reason, /partial counterclockwise.*Join Close/i);
  assert.deepEqual(history.document.entities[0], arc("source", 350, 45));
  assert.ok(history.joinEntities("source", [], true).changed);
  assert.deepEqual(history.document.entities[0], { id: "source", kind: "circle", layerId: "0", center: p(0, 0), radius: 10 });
  assert.equal(history.document.entities[1].id, "across");
});

test("polyline consumes a unique cycle, reverses candidate bulges, and reports displaced dormant facts", () => {
  const history = drawing(path("source", [v(0, 0), v(10, 0, 2)]),
    path("right", [v(10, 10), v(10, 0, -1)]), line("top", p(10, 10), p(0, 10)), line("left", p(0, 10), p(0, 0)));
  const result = history.joinEntities("source", ["left", "top", "right"]);
  assert.deepEqual(result.consumedIds, ["right", "top", "left"]);
  assert.deepEqual(result.lostDormantBulges, [{ id: "source", bulge: 2 }, { id: "right", bulge: -1 }]);
  const [joined] = history.document.entities;
  assert.equal(joined.kind, "polyline");
  assert.equal(joined.closed, true);
  assert.deepEqual(joined.vertices, [v(0, 0), v(10, 0), v(10, 10), v(0, 10)]);
});

test("polyline rejects ambiguous branches and distinguishes an exact authored gap", () => {
  const history = drawing(path("source", [v(0, 0), v(10, 0)]),
    line("up", p(10, 0), p(10, 10)), line("down", p(10, 0), p(10, -10)),
    line("gap", p(10 + 1e-13, 0), p(20, 0)));
  const prior = history.document;
  assert.throws(() => history.joinEntities("source", ["up", "down", "gap"]), /branch or ambiguous endpoint/);
  assert.equal(history.document, prior);
  assert.equal(history.joinEntities("source", ["gap"]).changed, false);
  assert.equal(history.document, prior);
});

test("polyline rejoins an oblique translated exploded semicircle without changing its bulge", () => {
  const offset = 1e9;
  const angle = 13 * Math.PI / 180;
  const x = 10 * Math.cos(angle);
  const y = 10 * Math.sin(angle);
  const vertices = [v(offset, offset, -1), v(offset + x, offset + y)];
  const [segment] = polylineSegments(path("old", vertices));
  assert.equal(segment.kind, "arc");
  const history = drawing(path("source", [v(offset - x, offset - y), v(offset, offset)]),
    { ...canonicalPolylineArc(segment), id: "arc", layerId: "0" },
    line("end", vertices[1].point, p(offset + 2 * x, offset + 2 * y)));
  const result = history.joinEntities("source", ["end", "arc"]);
  assert.deepEqual(result.consumedIds, ["arc", "end"]);
  const [joined] = history.document.entities;
  assert.equal(joined.kind, "polyline");
  assert.deepEqual(joined.vertices.slice(1, 3), vertices);
});
