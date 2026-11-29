import assert from "node:assert/strict";
import test from "node:test";
import { projectedEntities } from "../src/blocks.ts";
import { createDocument, History, parseDocument, serializeDocument, type BlockInstance, type PrimitiveEntity } from "../src/cad.ts";
import { dimensionFromPoints, dimensionLayout } from "../src/dimensions.ts";
import { readDxf, writeDxf } from "../src/dxf.ts";
import { CAD_TEXT_FONT, layoutText } from "../src/typography.ts";

const p = (x: number, y: number) => ({ x, y });
const source = {
  kind: "text", id: "text", layerId: "0", position: p(2, 3), text: "F", height: 2,
  rotation: 0, handedness: 1, fontId: CAD_TEXT_FONT,
} as const satisfies PrimitiveEntity;
const instance = {
  kind: "insert", id: "outer", layerId: "0", blockId: "outer", position: p(0, 4),
  rotation: 0, scale: 2, handedness: 1,
} as const satisfies BlockInstance;
const alongX = [{ x: 0, y: 0 }, { x: 1, y: 0 }] as const;

test("Mirror text outlines and DXF retain reflection, anchored baseline, and setting", () => {
  const history = new History(createDocument());
  history.execute({ type: "add", entity: source });
  history.execute({ type: "set-mirrtext", enabled: true });
  history.execute({ type: "mirror", copies: [{ id: source.id }], erase: true, axisStart: alongX[0], axisEnd: alongX[1] });
  const reflected = history.document.entities[0];
  assert.equal(reflected.kind, "text");
  assert.deepEqual(reflected.position, p(2, -3));
  assert.equal(reflected.handedness, -1);
  const original = layoutText(source);
  const result = layoutText(reflected);
  assert.deepEqual(result.min, p(original.min.x, -original.max.y));
  assert.deepEqual(result.max, p(original.max.x, -original.min.y));
  assert.equal(result.advance, original.advance);
  const dxf = readDxf(writeDxf(history.document).source).document;
  assert.equal(dxf.mirrorText, true);
  const [dxfText] = dxf.entities;
  assert.equal(dxfText.kind, "text");
  assert.equal(dxfText.handedness, -1);
  assert.deepEqual(layoutText(dxfText).min, result.min);
  assert.equal(history.undo(), true);
  assert.equal(history.undo(), true);
  assert.equal(history.document.mirrorText, false);
});

test("Nested reflected inserts preserve shared definitions and signed Explode placement", () => {
  const inner: BlockInstance = {
    ...instance, id: "inner", blockId: "inner", position: p(7, 11), rotation: 90, scale: 0.5, handedness: -1,
  };
  const arm = { kind: "line", id: "arm", layerId: "0", start: p(2, 3), end: p(3, 5) } as const;
  const history = new History({ ...createDocument(), blocks: [
    { id: "inner", name: "Inner", basePoint: p(2, 3), entities: [source, arm] },
    { id: "outer", name: "Outer", basePoint: p(1, 2), entities: [inner] },
  ], entities: [instance] });
  history.execute({ type: "mirror", copies: [{ id: instance.id }], erase: true, axisStart: alongX[0], axisEnd: alongX[1] });
  const actual = history.document.entities[0];
  assert.equal(actual.kind, "insert");
  assert.equal(actual.handedness, -1);
  assert.equal(actual.blockId, "outer");
  const [text, line] = projectedEntities(history.document)[0].members.map(member => member.entity);
  assert.equal(text.kind, "text");
  assert.equal(text.handedness, 1);
  assert.equal(text.rotation, 270);
  assert.equal(line.kind, "line");
  assert.deepEqual(line.start, p(12, -22));
  assert.deepEqual(line.end, p(14, -23));
  history.explodeEntities([instance.id], (input, index) => input + ":" + index);
  const child = history.document.entities[0];
  assert.equal(child.kind, "insert");
  assert.equal(child.handedness, 1);
  assert.equal(child.rotation, 270);
  assert.deepEqual(projectedEntities(history.document)[0].members.map(member => member.entity), [text, line]);
  assert.equal(parseDocument(serializeDocument(history.document)).version, 18);
});

test("Reflected block dimensions regenerate readable labels and survive direct Explode", () => {
  const dimension = {
    ...dimensionFromPoints("horizontal", p(0, 0), p(4, 0), p(1, 2), 1), id: "dim", layerId: "0",
  };
  const history = new History({ ...createDocument(), mirrorText: true, blocks: [
    { id: "outer", name: "Outer", basePoint: p(0, 0), entities: [dimension] },
  ], entities: [{ ...instance, position: p(1, 2), handedness: -1 }] });
  const member = projectedEntities(history.document)[0].members[0].entity;
  assert.equal(member.kind, "dimension");
  assert.deepEqual(member.start, p(1, 2));
  assert.deepEqual(member.end, p(9, 2));
  assert.deepEqual(member.placement, p(3, -2));
  const layout = dimensionLayout(member);
  assert.equal(layout.label.text, "8");
  assert.equal(layout.label.handedness, 1);
  assert.equal(layout.label.rotation, 0);
  assert.ok(layout.label.position.y > -2);
  history.explodeEntities([instance.id], (input, index) => input + ":" + index);
  const exploded = history.document.entities[0];
  assert.equal(exploded.kind, "dimension");
  assert.equal(dimensionLayout(exploded).label.position.y, layout.label.position.y);
  assert.deepEqual(dimensionLayout(exploded).dimensionLine, layout.dimensionLine);
});
