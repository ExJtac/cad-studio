import assert from "node:assert/strict";
import test from "node:test";
import { bounds, History, parseDocument, serializeDocument, snapCandidates, type Entity } from "../src/cad.ts";

const circle: Entity = { id: "circle", layerId: "0", kind: "circle", center: { x: 5.375, y: -1.25 }, radius: 2.125 };
const line: Entity = { id: "line", layerId: "0", kind: "line", start: { x: -5, y: 4.5 }, end: { x: 7.5, y: 3.25 } };

test("batches validate fully before committing and preserve redo on failure", () => {
  const history = new History();
  const blank = history.document;
  history.execute([{ type: "add", entity: line }, { type: "add", entity: circle }]);
  const populated = history.document;
  assert.equal(history.undo(), true);
  assert.equal(history.document, blank);
  assert.throws(() => history.execute([{ type: "add", entity: line }, { type: "add", entity: line }]), /Duplicate entity/);
  assert.equal(history.document, blank);
  assert.equal(history.canRedo, true);
  assert.equal(history.redo(), true);
  assert.equal(history.document, populated);
  history.execute({ type: "move", ids: ["line", "circle"], delta: { x: 0.0625, y: -8 } });
  assert.deepEqual(history.document.entities, [
    { ...line, start: { x: -4.9375, y: -3.5 }, end: { x: 7.5625, y: -4.75 } },
    { ...circle, center: { x: 5.4375, y: -9.25 } },
  ]);
});

test("native format preserves geometry and rejects unknown fields before replacement", () => {
  const history = new History();
  history.execute({ type: "add", entity: circle });
  const source = serializeDocument(history.document);
  assert.deepEqual(parseDocument(source), history.document);
  assert.deepEqual(bounds(history.document.entities), { minX: 3.25, minY: -3.375, maxX: 7.5, maxY: 0.875 });
  assert.ok(snapCandidates(circle).some(candidate => candidate.mode === "quadrant" && candidate.point.x === 5.375 && candidate.point.y === -3.375));
  assert.throws(() => parseDocument(source.replace('"radius": 2.125', '"radius": 2.125, "style": {}')), /Unsupported field/);
  const previous = history.document;
  assert.throws(() => history.replace({ ...previous, activeLayerId: "missing" }), /Active layer/);
  assert.equal(history.document, previous);
});

test("layer locks protect entity geometry and unit assignments preserve coordinate values", () => {
  const history = new History();
  history.execute({ type: "add", entity: line });
  const layer = history.document.layers[0];
  history.execute({ type: "put-layer", layer: { ...layer, locked: true } });
  assert.throws(() => history.execute({ type: "delete", ids: [line.id] }), /unlocked/);
  history.execute({ type: "set-units", units: "in" });
  assert.deepEqual(history.document.entities, [line]);
  assert.equal(history.document.units, "in");
});

test("copy, rotate and scale preserve identity rules and transform geometry about the model base", () => {
  const history = new History();
  const arc: Entity = { id: "arc", layerId: "0", kind: "arc", center: { x: 2, y: 3 }, radius: 0.5, startAngle: 350, sweepAngle: 80 };
  history.execute([
    { type: "add", entity: arc },
    { type: "copy", copies: [{ id: "arc", newId: "clone" }], delta: { x: 1, y: -1 } },
  ]);
  assert.deepEqual(history.document.entities[0], arc);
  history.execute([
    { type: "rotate", ids: ["clone"], base: { x: 1, y: 1 }, angle: 90 },
    { type: "scale", ids: ["clone"], base: { x: 1, y: 1 }, factor: 2 },
  ]);
  assert.deepEqual(history.document.entities[1], {
    ...arc, id: "clone", center: { x: -1, y: 5 }, radius: 1, startAngle: 80,
  });
  assert.equal(history.undo(), true);
  assert.deepEqual(history.document.entities[1], { ...arc, id: "clone", center: { x: 3, y: 2 } });
  assert.equal(history.redo(), true);
  const previous = history.document;
  assert.throws(() => history.execute({ type: "scale", ids: ["clone", "arc"], base: { x: 1, y: 1 }, factor: 0 }), /positive/);
  assert.throws(() => history.execute({ type: "copy", copies: [{ id: "arc", newId: "clone" }], delta: { x: 0, y: 0 } }), /Duplicate entity/);
  assert.throws(() => history.execute({ type: "scale", ids: ["clone", "arc"], base: { x: 1, y: 1 }, factor: Number.MAX_VALUE }), /finite/);
  assert.equal(history.document, previous);
  assert.equal(history.execute({ type: "rotate", ids: ["clone"], base: { x: 1, y: 1 }, angle: 360 }), false);
});
