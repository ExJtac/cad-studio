import { strict as assert } from "node:assert";
import test from "node:test";
import { History, type Entity } from "../src/cad.ts";

const point = (x: number, y: number) => ({ x, y });
const line = (id: string, start: ReturnType<typeof point>, end: ReturnType<typeof point>): Entity =>
  ({ kind: "line", id, layerId: "0", start, end });
const arc = (id: string, startAngle: number, sweepAngle: number, center = point(0, 0), radius = 10): Entity =>
  ({ kind: "arc", id, layerId: "0", center, radius, startAngle, sweepAngle });
function drawing(...entities: Entity[]) {
  const history = new History();
  history.execute({ type: "add-many", entities });
  return history;
}

test("multiple Join preserves two disjoint loops with collinear edges alongside a homogeneous gapped group", () => {
  const left = [line("a", point(0, 0), point(4, 0)), line("b", point(4, 0), point(4, 4)),
    line("c", point(4, 4), point(0, 4)), line("d", point(0, 4), point(0, 0))];
  const right = [line("e", point(10, 0), point(14, 0)), line("f", point(14, 0), point(14, 4)),
    line("g", point(14, 4), point(10, 4)), line("h", point(10, 4), point(10, 0))];
  const history = drawing(...left, ...right, line("line-1", point(25, 0), point(20, 0)),
    line("line-2", point(27, 0), point(29, 0)));
  const before = history.document;
  const result = history.joinMultiple(before.entities.toReversed().map(item => item.id));
  assert.deepEqual(result.groups.map(({ outputId, kind }) => [outputId, kind]), [["a", "polyline"], ["e", "polyline"], ["line-1", "line"]]);
  assert.deepEqual(result.skipped, []);
  const [first, second, extended] = history.document.entities;
  assert.equal(first.kind, "polyline");
  assert.equal(second.kind, "polyline");
  assert.ok(first.closed && second.closed);
  assert.deepEqual(first.vertices.map(vertex => vertex.point), left.map(item => item.kind === "line" && item.start));
  assert.deepEqual(second.vertices.map(vertex => vertex.point), right.map(item => item.kind === "line" && item.start));
  assert.deepEqual(extended, line("line-1", point(29, 0), point(20, 0)));
  assert.ok(history.undo());
  assert.equal(history.document, before);
});

test("multiple Join constructs a mixed path without a polyline seed and leaves branched groups", () => {
  const history = drawing(line("main", point(0, 0), point(1, 0)), arc("round", 270, 90, point(1, 1), 1),
    line("tail", point(2, 2), point(2, 1)), line("branch-a", point(5, 6), point(6, 6)),
    line("branch-b", point(6, 6), point(6, 7)), line("branch-c", point(6, 6), point(7, 5)));
  const result = history.joinMultiple(history.document.entities.map(item => item.id));
  assert.deepEqual(result.groups, [{ outputId: "main", kind: "polyline", consumedIds: ["round", "tail"] }]);
  assert.deepEqual(result.skipped.map(item => item.id), ["branch-a", "branch-b", "branch-c"]);
  const [shape] = history.document.entities;
  assert.equal(shape.kind, "polyline");
  assert.deepEqual(shape.vertices.map(vertex => vertex.point), [point(0, 0), point(1, 0), point(2, 1), point(2, 2)]);
  assert.equal(shape.vertices[1].bulge, Math.tan(Math.PI / 8));
});

test("multiple Join circles require full angular coverage, and tie gaps use the smallest start", () => {
  const history = drawing(arc("full-1", 0, 180), arc("full-2", 180, 180),
    arc("tie-1", 0, 90, point(30, 0)), arc("tie-2", 180, 90, point(30, 0)));
  const result = history.joinMultiple(history.document.entities.map(item => item.id));
  assert.deepEqual(result.groups.map(({ outputId, kind }) => [outputId, kind]), [["full-1", "circle"], ["tie-1", "arc"]]);
  assert.deepEqual(history.document.entities[1], arc("tie-1", 0, 270, point(30, 0)));

  const narrow = drawing(arc("start", 0, 180), arc("end", 180, 180 - 2 ** -45));
  const before = narrow.document;
  assert.throws(() => narrow.joinMultiple(["start", "end"]), /remaining angular gap/);
  assert.equal(narrow.document, before);
});

test("a locked participating group rolls back other valid groups", () => {
  const history = drawing(line("free-a", point(0, 0), point(1, 0)), line("free-b", point(2, 0), point(3, 0)));
  const layer = { id: "locked", name: "Locked", color: "#123456", visible: true, locked: false };
  history.execute([
    { type: "put-layer", layer },
    { type: "add", entity: { ...line("locked-a", point(0, 1), point(1, 1)), layerId: layer.id } },
    { type: "add", entity: line("free-c", point(2, 1), point(3, 1)) },
    { type: "put-layer", layer: { ...layer, locked: true } },
  ]);
  const before = history.document;
  assert.throws(() => history.joinMultiple(before.entities.map(item => item.id)), /Locked.*visible and unlocked/);
  assert.equal(history.document, before);
});
