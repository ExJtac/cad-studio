import { strict as assert } from "node:assert";
import test from "node:test";
import { History } from "../src/cad.ts";
import { arcEndpoints } from "../src/geometry.ts";

const point = (x: number, y: number) => ({ x, y });
const vertex = (x: number, y: number, bulge = 0) => ({ point: point(x, y), bulge });
const generateIds = () => {
  let id = 0;
  return () => `piece-${++id}`;
};

test("explode uses canonical CCW arcs and retains straight endpoints, layer, and unsupported selections", () => {
  const history = new History();
  const layer = { id: "parts", name: "Parts", color: "#123456", visible: true, locked: false };
  history.execute([
    { type: "put-layer", layer },
    { type: "add", entity: { kind: "polyline", id: "path", layerId: layer.id, closed: true,
      vertices: [vertex(0, 0, -1), vertex(10, 0), vertex(10, 10, 1)] } },
    { type: "add", entity: { kind: "circle", id: "circle", layerId: "0", center: point(30, 20), radius: 1 } },
  ]);
  const before = history.document;
  const result = history.explodePolylines(["circle", "path"], generateIds());
  assert.deepEqual(result, { changed: true, explodedIds: ["path"], pieceIds: ["piece-1", "piece-2", "piece-3"],
    skipped: [{ id: "circle", kind: "circle" }] });
  const [circle, clockwise, line, closure] = history.document.entities;
  assert.deepEqual(circle, before.entities[1]);
  assert.equal(clockwise.kind, "arc");
  assert.deepEqual(arcEndpoints(clockwise), [point(10, 0), point(0, 0)]);
  assert.equal(clockwise.sweepAngle, 180);
  assert.deepEqual(line, { id: "piece-2", layerId: layer.id, kind: "line", start: point(10, 0), end: point(10, 10) });
  assert.equal(closure.kind, "arc");
  assert.equal(closure.layerId, layer.id);
  const [start, end] = arcEndpoints(closure);
  assert.ok(Math.hypot(start.x - 10, start.y - 10) < 1e-12);
  assert.ok(Math.hypot(end.x, end.y) < 1e-12);
  const after = history.document;
  assert.ok(history.undo());
  assert.equal(history.document, before);
  assert.ok(history.redo());
  assert.equal(history.document, after);
});

test("explode is atomic for shallow arc precision, occupied IDs, and locked eligible layers", () => {
  const history = new History();
  const layer = { id: "protected", name: "Protected", color: "#123456", visible: true, locked: false };
  history.execute([
    { type: "put-layer", layer },
    { type: "add", entity: { kind: "polyline", id: "plain", layerId: "0", closed: false,
      vertices: [vertex(0, 0), vertex(0, 10, 2)] } },
    { type: "add", entity: { kind: "polyline", id: "shallow", layerId: "0", closed: false,
      vertices: [vertex(0, 0, 1e-8), vertex(10, 0)] } },
    { type: "add", entity: { kind: "polyline", id: "locked", layerId: layer.id, closed: false,
      vertices: [vertex(10, 0), vertex(10, 5)] } },
    { type: "put-layer", layer: { ...layer, locked: true } },
  ]);
  const before = history.document;
  assert.throws(() => history.explodePolylines(["plain", "shallow"], generateIds()), /shallow.*segment 1.*precise standalone arc/i);
  assert.throws(() => history.explodePolylines(["plain"], () => "plain"), /Duplicate entity ID/);
  assert.throws(() => history.explodePolylines(["plain", "locked"], generateIds()), /Protected.*visible and unlocked/);
  assert.equal(history.document, before);
  assert.deepEqual(history.explodePolylines(["plain"], generateIds()).pieceIds, ["piece-1"]);
});

test("a translated major arc is admitted when its canonical geometry retains the bulge", () => {
  const history = new History();
  history.execute({ type: "add", entity: { kind: "polyline", id: "major", layerId: "0", closed: false,
    vertices: [vertex(100_000, 40_000, -2), vertex(100_010, 40_000)] } });
  assert.deepEqual(history.explodePolylines(["major"], generateIds()).pieceIds, ["piece-1"]);
  const [arc] = history.document.entities;
  assert.equal(arc.kind, "arc");
  assert.ok(arc.sweepAngle > 180);
  assert.equal(arc.radius, 6.25);
  const [start, end] = arcEndpoints(arc);
  assert.ok(Math.hypot(start.x - 100_010, start.y - 40_000) < 1e-10);
  assert.ok(Math.hypot(end.x - 100_000, end.y - 40_000) < 1e-10);
});
