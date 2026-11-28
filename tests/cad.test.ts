import assert from "node:assert/strict";
import test from "node:test";
import { bounds, History, parseDocument, serializeDocument, snapPoints, type Entity } from "../src/cad.ts";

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
  assert.deepEqual(snapPoints(circle)[4], { x: 5.375, y: -3.375 });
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
