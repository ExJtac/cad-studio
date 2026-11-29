import assert from "node:assert/strict";
import { test } from "node:test";
import { createDocument, History, type BlockDefinition, type BlockInstance } from "./cad.ts";
import { validateBlockGraph } from "./block-graph.ts";
import { polylineWidthInk } from "./polyline-width.ts";
import type { Polyline } from "./polyline.ts";

const strip = (y: number, width: number): Polyline => ({
  kind: "polyline", closed: false,
  vertices: [{ point: { x: 0, y }, bulge: 0, width: { start: width, end: width } },
    { point: { x: 10, y }, bulge: 0 }],
});

test("translated widths refuse collapsed cap sides and retain the nearby representable pair", () => {
  const height = 2 ** 53;
  assert.throws(() => polylineWidthInk(strip(height, 2)), /width.*represent/);
  assert.deepEqual(polylineWidthInk(strip(height, 4)), [[
    { x: 0, y: height - 2 }, { x: 10, y: height - 2 },
    { x: 10, y: height + 2 }, { x: 0, y: height + 2 },
  ]]);
  const subnormal = 2 * Number.MIN_VALUE;
  assert.equal(polylineWidthInk(strip(0, subnormal))[0][2].y, Number.MIN_VALUE);
});

test("a valid block width survives a nearby placement and refuses an unrepresentable world placement atomically", () => {
  const history = new History();
  history.execute({ type: "add", entity: { ...strip(0, 2), id: "line-width", layerId: "0" } });
  history.execute({ type: "define-block", blockId: "strip", name: "Strip", basePoint: { x: 0, y: 0 }, sourceIds: ["line-width"] });
  const insert = (id: string, y: number) => ({
    type: "add" as const, entity: {
      kind: "insert" as const, id, layerId: "0", blockId: "strip", position: { x: 0, y },
      scale: 1, rotation: 0, handedness: 1 as const,
    },
  });
  history.execute(insert("working", 2 ** 52 - 4));
  const document = history.document;
  assert.throws(() => history.execute(insert("lost", 2 ** 53)), /width.*represent/);
  assert.equal(history.document, document);
});


test("block expansion preflights additional width polygons without materializing repeated inserts", () => {
  const insert = (id: string, blockId: string): BlockInstance => ({
    kind: "insert", id, blockId, position: { x: 0, y: 0 }, rotation: 0, scale: 1, handedness: 1, layerId: "0",
  });
  const fixture = (wide: boolean, repeats: number) => {
    const vertices = Array.from({ length: 16 }, (_, index) => ({
      point: { x: index * 10, y: index % 2 }, bulge: 0,
      ...(wide && index < 15 ? { width: { start: 2, end: 2 } } : {}),
    }));
    const blocks: BlockDefinition[] = [{
      id: "leaf", name: "Leaf", basePoint: { x: 0, y: 0 },
      entities: [{ kind: "polyline", id: "polyline", layerId: "0", vertices, closed: false }],
    }];
    for (let index = 0; index < repeats; index++) {
      const child = blocks.at(-1)!.id;
      blocks.push({
        id: `d${index}`, name: `Repeat ${index}`, basePoint: { x: 0, y: 0 },
        entities: [insert(`a${index}`, child), insert(`b${index}`, child)],
      });
    }
    return { ...createDocument(), blocks, entities: [insert("root", blocks.at(-1)!.id)] };
  };
  validateBlockGraph(fixture(false, 11));
  validateBlockGraph(fixture(true, 3));
  const history = new History();
  history.execute({ type: "rename", name: "Keep redo" });
  history.undo();
  const before = history.document;
  assert.throws(() => history.replace(fixture(true, 11)), /Block expansion costs.*weighted bytes/);
  assert.equal(history.document, before);
  assert.equal(history.canRedo, true);
});
