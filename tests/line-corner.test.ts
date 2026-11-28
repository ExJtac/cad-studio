import assert from "node:assert/strict";
import test from "node:test";
import { History } from "../src/cad.ts";
import { cornerGeometry } from "../src/line-corner.ts";

const line = (x: number, y: number, x2: number, y2: number) => ({ kind: "line", start: { x, y }, end: { x: x2, y: y2 } } as const);
const a = line(0, 0, 10, 0);
const b = line(10, 0, 10, 10);
const start = { endpoint: "start" } as const;
const end = { endpoint: "end" } as const;
const radius = { kind: "fillet", radius: 2 } as const;
const twoThree = { kind: "chamfer", firstDistance: 2, secondDistance: 3 } as const;
const join = { kind: "arc", center: { x: 8, y: 2 }, radius: 2, startAngle: 270, sweepAngle: 90 } as const;

test("radius-2 fillet produces the tangent arc and preserves both picked rays", () => {
  assert.deepEqual(cornerGeometry(a, b, start, end, radius), { first: line(0, 0, 8, 0), second: line(10, 2, 10, 10), join });
  assert.deepEqual(cornerGeometry(a, b, { point: { x: 4, y: 0 } }, { point: { x: 10, y: 6 } }, radius, false), { first: a, second: b, join });
  assert.deepEqual(cornerGeometry(line(0, 0, 5, 0), line(10, 5, 10, 10), start, end, radius), {
    first: line(0, 0, 8, 0), second: line(10, 2, 10, 10), join,
  });
  const large = 1e16;
  const first = line(large, large, large + 8, large);
  const second = line(large + 8, large, large + 8, large + 8);
  assert.throws(() => cornerGeometry(first, second, start, end, { kind: "fillet", radius: 3 }), /retain its requested geometry/);
  assert.deepEqual(cornerGeometry(first, second, start, end, { kind: "fillet", radius: 2 }).join, {
    kind: "arc", center: { x: large + 6, y: large + 2 }, radius: 2, startAngle: 270, sweepAngle: 90,
  });
});

test("chamfer assigns distances in supplied order and handles one zero side", () => {
  assert.deepEqual(cornerGeometry(a, b, start, end, twoThree), {
    first: line(0, 0, 8, 0), second: line(10, 3, 10, 10), join: line(8, 0, 10, 3),
  });
  assert.deepEqual(cornerGeometry(b, a, end, start, twoThree, false), {
    first: b, second: a, join: line(10, 2, 7, 0),
  });
  assert.deepEqual(cornerGeometry(a, b, start, end, { kind: "chamfer", firstDistance: 0, secondDistance: 3 }).join,
    line(10, 0, 10, 3));
});

test("invalid directions and unrepresentable retained pieces produce clear corner errors", () => {
  assert.throws(() => cornerGeometry(a, line(0, 1, 10, 1), start, end, radius), /Parallel/);
  assert.throws(() => cornerGeometry(a, line(0, 0, 6, 0), start, end, radius), /Coincident/);
  assert.throws(() => cornerGeometry(a, b, { point: { x: 10, y: 0 } }, end, radius), /farther from the corner/);
  assert.throws(() => cornerGeometry(a, b, end, end, radius), /no retained line endpoint/);
  assert.throws(() => cornerGeometry(a, b, start, end, { kind: "fillet", radius: 10 }), /no positive retained line length/);
  assert.throws(() => cornerGeometry(a, b, start, end, { kind: "chamfer", firstDistance: -1, secondDistance: 2 }), /nonnegative/);
  const zero = { kind: "fillet", radius: 0 } as const;
  assert.deepEqual(cornerGeometry(line(0, 0, 5, 0), line(10, 5, 10, 10), start, end, zero), { first: a, second: b });
  assert.deepEqual(cornerGeometry(a, b, start, end, zero, false), { first: a, second: b });
});

test("History writes both corner operands and a join atomically while no-op preserves redo", () => {
  const history = new History();
  history.execute([
    { type: "add", entity: { ...a, id: "a", layerId: "0" } },
    { type: "add", entity: { ...b, id: "b", layerId: "0" } },
  ]);
  const before = history.document;
  const command = { type: "fillet", firstId: "a", secondId: "b", firstPick: start, secondPick: end, radius: 2 } as const;
  assert.throws(() => history.execute(command), /new entity ID/);
  assert.equal(history.document, before);
  assert.throws(() => history.execute({ ...command, joinId: "a" }), /Duplicate entity ID/);
  assert.equal(history.document, before);
  assert.equal(history.execute({ ...command, joinId: "arc" }), true);
  const after = history.document;
  assert.deepEqual(after.entities, [
    { ...line(0, 0, 8, 0), id: "a", layerId: "0" },
    { ...line(10, 2, 10, 10), id: "b", layerId: "0" },
    { ...join, id: "arc", layerId: "0" },
  ]);
  assert.equal(history.undo(), true);
  assert.equal(history.execute({ ...command, radius: 0 }), false);
  assert.equal(history.execute({ ...command, radius: 0, trim: false }), false);
  assert.equal(history.canRedo, true);
  assert.equal(history.redo(), true);
  assert.equal(history.document, after);
});

test("No Trim reads visible locked lines and enforces writable join layers", () => {
  const history = new History();
  const layers = ["source", "joins"].map(id => ({ id, name: id, color: "#123456", visible: true, locked: false }));
  history.execute([
    ...layers.map(layer => ({ type: "put-layer" as const, layer })),
    { type: "add", entity: { ...a, id: "a", layerId: "source" } },
    { type: "add", entity: { ...b, id: "b", layerId: "0" } },
    { type: "activate-layer", id: "joins" },
    { type: "put-layer", layer: { ...layers[0], locked: true } },
  ]);
  const state = history.document;
  const command = {
    type: "chamfer", firstId: "a", secondId: "b", firstPick: start, secondPick: end,
    firstDistance: 2, secondDistance: 3, joinId: "join",
  } as const;
  assert.throws(() => history.execute(command), /unlocked/);
  assert.equal(history.document, state);
  history.execute({ ...command, trim: false });
  assert.deepEqual(history.document.entities.slice(0, 2), state.entities);
  assert.equal(history.document.entities[2].layerId, "joins");
  history.undo();
  history.execute({ type: "put-layer", layer: { ...layers[1], locked: true } });
  assert.throws(() => history.execute({ ...command, trim: false }), /joins.*unlocked/);
  history.execute({ type: "put-layer", layer: { ...layers[0], visible: false } });
  assert.throws(() => history.execute({ ...command, trim: false }), /hidden layer/);
});
