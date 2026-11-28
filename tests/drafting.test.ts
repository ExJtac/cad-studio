import assert from "node:assert/strict";
import test from "node:test";
import { History, parseDocument, serializeDocument, snapCandidates, type Entity } from "../src/cad.ts";
import { straightPolyline } from "../src/polyline.ts";
import { parseDisplacement, resolvePoint, resolvePoints, tokenizeCommand } from "../src/command-input.ts";

test("Cartesian and signed polar coordinates resolve from the prior operation point", () => {
  const [, ...tokens] = tokenizeCommand("line 10, 20 @ 2, -3 @ -5 < 90 5 < -90");
  const points = resolvePoints(tokens.map(token => token.value));
  assert.deepEqual(points, [
    { x: 10, y: 20 }, { x: 12, y: 17 }, { x: 12, y: 12 }, { x: 0, y: -5 },
  ]);
  assert.throws(() => resolvePoint("@-5<90"), /preceding point/);
  assert.throws(() => resolvePoint("@1e308,1", { x: 1e308, y: 0 }), /numeric range/);
  assert.deepEqual(parseDisplacement("2,-3"), { x: 2, y: -3 });
  assert.throws(() => parseDisplacement("@2,-3"), /Cartes/);
  assert.throws(() => parseDisplacement("2<45"), /Cartes/);
});

test("guarded history undo checks the currently owned revision and does not cross unrelated edits", () => {
  const history = new History();
  const initial = history.revision;
  history.execute({
    type: "add", entity: {
      kind: "line", id: "line", layerId: "0", start: resolvePoint("-5<90"), end: { x: 0, y: 4 },
    },
  });
  const line = history.revision;
  const [entity] = history.document.entities;
  assert.equal(entity.kind, "line");
  assert.equal(entity.kind === "line" && Object.is(entity.start.x, 0), true);
  assert.deepEqual(parseDocument(serializeDocument(history.document)), history.document);
  history.execute({ type: "rename", name: "Other edit" });
  const unrelated = history.revision;
  assert.equal(history.undo(line), false);
  assert.equal(history.revision, unrelated);
  assert.equal(history.document.name, "Other edit");
  assert.equal(history.undo(unrelated), true);
  assert.equal(history.revision, line);
  assert.equal(history.undo(line), true);
  assert.equal(history.revision, initial);
  assert.equal(history.redo(), true);
  assert.equal(history.revision, line);
  history.execute({ type: "rename", name: "New branch" });
  assert.notEqual(history.revision, unrelated);
  assert.equal(history.canRedo, false);
});

test("typed polyline midpoint candidates include closures and arc midpoints follow the circular sweep", () => {
  const polyline: Entity = {
    ...straightPolyline([{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 6 }], true), id: "poly", layerId: "0",
  };
  const midpoints = (entity: Entity) => snapCandidates(entity).filter(snap => snap.mode === "midpoint").map(snap => snap.point);
  assert.deepEqual(midpoints(polyline), [{ x: 4, y: 0 }, { x: 8, y: 3 }, { x: 4, y: 3 }]);
  assert.deepEqual(midpoints({ ...polyline, closed: false }), [{ x: 4, y: 0 }, { x: 8, y: 3 }]);
  const arc: Entity = {
    kind: "arc", id: "arc", layerId: "0", center: { x: 3, y: 4 }, radius: 10, startAngle: 270, sweepAngle: 180,
  };
  assert.deepEqual(midpoints(arc), [{ x: 13, y: 4 }]);
  assert.ok(snapCandidates(arc).some(candidate => candidate.mode === "center" && candidate.point.x === 3));
});

test("an owned head can have no retained Undo history after the bounded history window", () => {
  const history = new History();
  history.execute({ type: "rename", name: "Oldest retained drawing" });
  const oldest = history.revision;
  for (let index = 0; index < 100; index++) history.execute({ type: "rename", name: `Renamed ${index}` });
  for (let index = 0; index < 100; index++) assert.equal(history.undo(history.revision), true);
  assert.equal(history.revision, oldest);
  assert.equal(history.canUndo, false);
  assert.equal(history.undo(oldest), false);
  assert.equal(history.document.name, "Oldest retained drawing");
});
