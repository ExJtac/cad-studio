import { strict as assert } from "node:assert";
import test from "node:test";
import { History, type Entity } from "../src/cad.ts";
import { dimensionLayout } from "../src/dimensions.ts";
import { reflectionFrame } from "../src/reflection.ts";
import { CAD_TEXT_FONT, layoutText } from "../src/typography.ts";

const p = (x: number, y: number) => ({ x, y });
const v = (x: number, y: number, bulge: number) => ({ point: p(x, y), bulge });
const axis = { axisStart: p(0, 0), axisEnd: p(0, 1) };
const tag = { layerId: "0" };
const sourceLine = { ...tag, id: "line", kind: "line" as const, start: p(1, 2), end: p(3, 4) };
function drawing(...entities: Entity[]) {
  const history = new History();
  history.execute({ type: "add-many", entities });
  return history;
}

test("Mirror keep adds six reflected entity kinds on the source layer", () => {
  const sourceText = { ...tag, id: "text", kind: "text" as const, position: p(2, 3), text: "CAD",
    rotation: 0, height: 2, handedness: 1 as const, fontId: CAD_TEXT_FONT };
  const sourceDimension = { ...tag, id: "dimension", kind: "dimension" as const, mode: "linear" as const, angle: 30,
    start: p(1, 2), end: p(4, 6), placement: p(1, 8), fontId: CAD_TEXT_FONT, textHeight: 1 };
  const history = drawing(sourceLine, { ...tag, id: "circle", kind: "circle", center: p(7, 3), radius: 5 },
    { ...tag, id: "arc", kind: "arc", center: p(2, 3), radius: 4, startAngle: 20, sweepAngle: 300 },
    { ...tag, id: "polyline", kind: "polyline", closed: false, vertices: [v(1, 0, 0.5), v(5, 0, -2)] },
    sourceText, sourceDimension);
  const before = history.document;
  const copies = before.entities.map(item => ({ id: item.id, newId: `new-${item.id}` }));
  assert.ok(history.execute({ type: "mirror", ...axis, copies }));
  assert.deepEqual(history.document.entities.slice(0, 6), before.entities);
  const [line, circle, arc, polyline, text, dimension] = history.document.entities.slice(6);
  assert.deepEqual(line, { ...sourceLine, id: "new-line", start: p(-1, 2), end: p(-3, 4) });
  assert.deepEqual(circle, { ...tag, id: "new-circle", kind: "circle", center: p(-7, 3), radius: 5 });
  assert.deepEqual(arc, { ...tag, id: "new-arc", kind: "arc", center: p(-2, 3), radius: 4, startAngle: 220, sweepAngle: 300 });
  assert.deepEqual(polyline, { ...tag, id: "new-polyline", kind: "polyline", closed: false, vertices: [v(-1, 0, -0.5), v(-5, 0, 2)] });
  assert.deepEqual(text, { ...sourceText, id: "new-text", position: p(-(2 + layoutText(sourceText).advance), 3) });
  assert.equal(dimension.kind, "dimension");
  assert.equal(dimension.mode, "linear");
  assert.equal(dimension.angle, 150);
  assert.deepEqual(dimension.placement, p(-1, 8));
  assert.ok(Math.abs(dimensionLayout(dimension).measurement - dimensionLayout(sourceDimension).measurement) < 1e-12);
  assert.ok(history.undo());
  assert.equal(history.document, before);
});

test("Mirror erase preserves IDs, and a statically on-axis line leaves redo intact", () => {
  const history = drawing(sourceLine, { ...sourceLine, id: "on-axis", start: p(0, 0), end: p(0, 4) });
  const before = history.document;
  assert.ok(history.execute({ type: "mirror", ...axis, erase: true, copies: [{ id: "line" }] }));
  assert.deepEqual(history.document.entities.map(item => item.id), ["line", "on-axis"]);
  assert.ok(history.undo());
  assert.equal(history.document, before);
  assert.equal(history.execute({ type: "mirror", ...axis, erase: true, copies: [{ id: "on-axis" }] }), false);
  assert.ok(history.canRedo);
  assert.throws(() => history.execute({ type: "mirror", ...axis, copies: [{ id: "line", newId: "on-axis" }] }), /Duplicate entity ID/);
  assert.throws(() => history.execute({ type: "mirror", ...axis, axisEnd: axis.axisStart, copies: [{ id: "line", newId: "new-line" }] }), /axis points must differ/);
  assert.equal(history.document, before);
  assert.ok(history.canRedo);
});

test("Mirror preserves oblique displacements near a translated axis", () => {
  const q = 1e16;
  const frame = reflectionFrame(p(0, 0), p(1, 1));
  for (const displacement of [2, 200, 2_000_000]) {
    assert.deepEqual(frame.project(p(q, q + displacement)), p(q + displacement, q));
  }
  assert.deepEqual(frame.project(p(q, q)), p(q, q));
  assert.deepEqual(reflectionFrame(p(1, 1), p(0, 0)).project(p(q, q + 2)), p(q + 2, q));
  const almostVertical = reflectionFrame(p(0, 0), p(Number.MIN_VALUE, 1e100));
  assert.deepEqual(almostVertical.project(p(0, 1e100)), p(2 * Number.MIN_VALUE, 1e100));
});

test("Mirror preserves a shallow polyline and rejects a batch across a locked layer", () => {
  const history = drawing({ ...tag, id: "shallow", kind: "polyline", closed: false, vertices: [v(0, 0, 1e-8), v(10, 0, 3)] });
  assert.ok(history.execute({ type: "mirror", axisStart: p(0, 0), axisEnd: p(10, 0), erase: true, copies: [{ id: "shallow" }] }));
  const [shape] = history.document.entities;
  assert.equal(shape.kind, "polyline");
  assert.deepEqual(shape.vertices, [v(0, 0, -1e-8), v(10, 0, -3)]);
  const layer = { id: "locked", name: "Locked", color: "#123456", visible: true, locked: false };
  history.execute([
    { type: "put-layer", layer },
    { type: "add", entity: { ...sourceLine, layerId: layer.id } },
    { type: "put-layer", layer: { ...layer, locked: true } },
  ]);
  const before = history.document;
  assert.throws(() => history.execute({ type: "mirror", ...axis, erase: true, copies: [{ id: "shallow" }, { id: "line" }] }),
    /Locked.*visible and unlocked/);
  assert.equal(history.document, before);
});
