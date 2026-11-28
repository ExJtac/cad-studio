import assert from "node:assert/strict";
import test from "node:test";
import type { PathCommand } from "fontkit";
import { History, type Entity, type Point } from "../src/cad.ts";
import { inkCrosses, selectInRegion } from "../src/selection.ts";
import { straightPolyline } from "../src/polyline.ts";
import { CAD_TEXT_FONT } from "../src/typography.ts";

const p = (x: number, y: number): Point => ({ x, y });

test("crossing selects actual curves and strokes, while window uses tight containment", () => {
  const history = new History();
  const entities: Entity[] = [
    { kind: "circle", center: p(0, 0), radius: 10, id: "circle", layerId: "0" },
    { kind: "arc", center: p(0, 0), radius: 10, startAngle: 350, sweepAngle: 100, id: "arc", layerId: "0" },
    { ...straightPolyline([p(-9, -9), p(9, -9), p(9, 9), p(-9, 9)], true), id: "loop", layerId: "0" },
    { kind: "line", start: p(-12, 12), end: p(12, -12), id: "line", layerId: "0" },
  ];
  history.execute(entities.map(entity => ({ type: "add", entity })));
  const drawing = history.document;
  assert.deepEqual(selectInRegion(drawing, p(1, 1), p(2, 2), "crossing"), []);
  assert.deepEqual(selectInRegion(drawing, p(9.8, -0.1), p(10, 0.1), "crossing"), ["circle", "arc"]);
  assert.deepEqual(selectInRegion(drawing, p(-10.2, -0.1), p(-10, 0.1), "crossing"), ["circle"]);
  assert.deepEqual(selectInRegion(drawing, p(-0.5, -0.5), p(0.5, 0.5), "crossing"), ["line"]);
  assert.deepEqual(selectInRegion(drawing, p(-0.5, -0.5), p(10, 10), "window"), []);
  assert.deepEqual(selectInRegion(drawing, p(-0.5, -2), p(10, 10), "window"), ["arc"]);
  assert.deepEqual(selectInRegion(drawing, p(9, 3), p(9, 4), "crossing"), ["loop"]);
});

test("outlined glyph hit tests distinguish holes, filled ink and tangential cubic roots", () => {
  const history = new History();
  history.execute({
    type: "add", entity: { kind: "text", id: "o", layerId: "0", text: "O", height: 10, position: p(0, 0), rotation: 0, handedness: 1, fontId: CAD_TEXT_FONT },
  });
  assert.deepEqual(selectInRegion(history.document, p(4, 4), p(6, 6), "crossing"), []);
  assert.deepEqual(selectInRegion(history.document, p(1.1, 4.8), p(1.3, 5.1), "crossing"), ["o"]);
  assert.deepEqual(selectInRegion(history.document, p(0, 4.8), p(1.2, 5.1), "crossing"), ["o"]);

  const commands: PathCommand[] = [
    { command: "moveTo", args: [-0.125, 0] },
    { command: "bezierCurveTo", args: [0.125, 1 / 3, -0.125, 2 / 3, 0.125, 1] },
  ];
  const bbox = { minX: -0.125, maxX: 0.125, minY: 0, maxY: 1, width: 0.25, height: 1 };
  assert.equal(inkCrosses({ minX: 0, maxX: 0.01, minY: 0.1, maxY: 0.2 }, [{ commands, bbox }]), false);
  assert.equal(inkCrosses({ minX: 0, maxX: 0.01, minY: 0.49, maxY: 0.51 }, [{ commands, bbox }]), true);
});

test("properties edits validate as one snapshot, preserve IDs and layer, and leave redo on no-op", () => {
  const history = new History();
  const circle = { kind: "circle", center: p(0, 0), radius: 7.25, id: "circle", layerId: "0" } as const;
  history.execute({ type: "add", entity: circle });
  const initial = history.document;
  const edited = { kind: "circle", center: p(2.125, 1e-10), radius: 8.75 } as const;
  history.execute({ type: "edit-geometry", id: "circle", geometry: edited });
  assert.deepEqual(history.document.entities[0], { ...edited, id: "circle", layerId: "0" });
  const updated = history.document;
  assert.equal(history.undo(), true);
  assert.equal(history.execute({ type: "edit-geometry", id: "circle", geometry: circle }), false);
  assert.equal(history.canRedo, true);
  assert.throws(() => history.execute({ type: "edit-geometry", id: "circle", geometry: { ...edited, radius: 0 } }), /positive/);
  assert.throws(() => history.execute({ type: "edit-geometry", id: "circle", geometry: { kind: "line", start: p(0, 0), end: p(2, 3) } }), /preserves the entity type/);
  assert.equal(history.document, initial);
  assert.equal(history.redo(), true);
  assert.equal(history.document, updated);
  history.execute({ type: "put-layer", layer: { ...history.document.layers[0], locked: true } });
  assert.deepEqual(selectInRegion(history.document, p(-20, -20), p(20, 20), "window"), ["circle"]);
  assert.throws(() => history.execute({ type: "edit-geometry", id: "circle", geometry: circle }), /unlocked/);
  history.execute({ type: "put-layer", layer: { ...history.document.layers[0], visible: false } });
  assert.deepEqual(selectInRegion(history.document, p(-20, -20), p(20, 20), "window"), []);
});
