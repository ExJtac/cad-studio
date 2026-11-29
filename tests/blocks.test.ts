import { strict as assert } from "node:assert";
import test from "node:test";
import { projectedEntities, projectedSnapCandidates, visibleProjectedEntities } from "../src/blocks.ts";
import { History, parseDocument, serializeDocument, type BlockInstance, type PrimitiveEntity } from "../src/cad.ts";
import { readDxf, writeDxf } from "../src/dxf.ts";
import { CAD_TEXT_FONT } from "../src/typography.ts";
import { selectInRegion } from "../src/selection.ts";

const point = (x: number, y: number) => ({ x, y });
const line: PrimitiveEntity = { kind: "line", id: "line", layerId: "0", start: point(5, 7), end: point(9, 7) };
const circle: PrimitiveEntity = { kind: "circle", id: "circle", layerId: "detail", center: point(7, 9), radius: 1 };
const detail = { id: "detail", name: "Detail", color: "#123456", visible: true, locked: false };
const placement = { id: "ref-layer", name: "Refs", color: "#654321", visible: true, locked: false };
function instance(id: string, position: ReturnType<typeof point>, rotation: number, scale: number): BlockInstance {
  return { kind: "insert", id, blockId: "door", position, rotation, scale, handedness: 1, layerId: placement.id };
}

test("one named definition projects and redefines all persistent instances", () => {
  const history = new History();
  history.execute([
    { type: "put-layer", layer: detail },
    { type: "put-layer", layer: placement },
    { type: "add-many", entities: [line, circle] },
    { type: "define-block", blockId: "door", name: "Door", basePoint: point(5, 7), sourceIds: ["line", "circle"] },
    { type: "add-many", entities: [instance("a", point(100, 200), 90, 2), instance("b", point(-10, 0), 0, 0.5)] },
  ]);
  assert.equal(history.document.version, 18);
  const before = history.document;
  assert.deepEqual(parseDocument(serializeDocument(before)), before);
  const projected = (id: string) => projectedEntities(history.document).find(group => group.owner.id === id)!;
  assert.deepEqual(projected("a").members.map(member => member.entity), [
    { ...line, layerId: placement.id, start: point(100, 200), end: point(100, 208) },
    { ...circle, center: point(96, 204), radius: 2 },
  ]);
  assert.deepEqual(projected("b").members.map(member => member.entity), [
    { ...line, layerId: placement.id, start: point(-10, 0), end: point(-8, 0) },
    { ...circle, center: point(-9, 1), radius: 0.5 },
  ]);
  assert.ok(projectedSnapCandidates(projected("a")).some(candidate => candidate.mode === "insertion" &&
    candidate.point.x === 100 && candidate.point.y === 200));
  assert.deepEqual(selectInRegion(history.document, point(99, 201), point(101, 207), "crossing"), ["a"]);
  assert.deepEqual(selectInRegion(history.document, point(99, 199), point(101, 209), "window"), []);
  history.execute([
    { type: "edit-geometry", id: "line", geometry: { kind: "line", start: point(5, 7), end: point(11, 7) } },
    { type: "redefine-block", blockId: "door", basePoint: point(5, 7), sourceIds: ["line", "circle"] },
  ]);
  assert.deepEqual(projected("a").members[0].entity, { ...line, layerId: placement.id, start: point(100, 200), end: point(100, 212) });
  assert.deepEqual(projected("b").members[0].entity, { ...line, layerId: placement.id, start: point(-10, 0), end: point(-7, 0) });
  assert.ok(history.undo());
  assert.equal(history.document, before);
});

test("block placement rejects silent displacement distortion and accepts representable large translations", () => {
  const history = new History();
  history.execute([
    { type: "put-layer", layer: placement },
    { type: "add", entity: { ...line, start: point(0, 0), end: point(3, 0) } },
    { type: "define-block", blockId: "door", name: "Door", basePoint: point(0, 0), sourceIds: ["line"] },
  ]);
  const before = history.document;
  assert.throws(() => history.execute({ type: "add", entity: instance("unrepresentable", point(1e16, 0), 0, 1) }),
    /Block instance "unrepresentable".*cannot preserve member geometry/);
  assert.equal(history.document, before);
  assert.ok(history.execute({ type: "add", entity: instance("representable", point(1e16, 0), 0, 2) }));
  const placed = projectedEntities(history.document).at(-1)!.members[0].entity;
  assert.equal(placed.kind, "line");
  assert.equal(placed.end.x - placed.start.x, 6);
});

test("define-convert, locked redefine and one-level explode use active and effective layers transactionally", () => {
  const history = new History();
  history.execute([
    { type: "put-layer", layer: detail },
    { type: "put-layer", layer: placement },
    { type: "activate-layer", id: placement.id },
    { type: "add-many", entities: [line, circle] },
    { type: "define-block", blockId: "door", name: "Door", basePoint: point(5, 7), sourceIds: ["line", "circle"], instanceId: "first" },
  ]);
  assert.deepEqual(history.document.entities, [instance("first", point(5, 7), 0, 1)]);
  history.execute([
    { type: "add", entity: line },
    { type: "put-layer", layer: { ...placement, locked: true } },
  ]);
  const locked = history.document;
  assert.throws(() => history.execute({ type: "redefine-block", blockId: "door", basePoint: point(0, 0), sourceIds: ["line"] }), /Refs.*visible and unlocked/);
  assert.equal(history.document, locked);
  history.execute([
    { type: "put-layer", layer: placement },
    { type: "put-layer", layer: { ...detail, visible: false } },
  ]);
  const hidden = history.document;
  assert.equal(visibleProjectedEntities(hidden)[0].members.length, 1);
  let nextId = 0;
  assert.throws(() => history.explodeEntities(["first"], () => `copy-${++nextId}`), /Detail.*visible and unlocked/);
  assert.equal(history.document, hidden);
  history.execute({ type: "put-layer", layer: detail });
  const whole = history.document;
  const exploded = history.explodeEntities(["first"], () => `copy-${++nextId}`);
  assert.deepEqual(exploded.pieceIds, ["copy-3", "copy-4"]);
  assert.deepEqual(history.document.entities.slice(-2).map(item => item.layerId), [placement.id, detail.id]);
  assert.ok(history.undo());
  assert.equal(history.document, whole);
});

test("block placement preserves relative positions of separate members", () => {
  const history = new History();
  const circles = [
    { ...circle, layerId: "0", id: "first", center: point(0, 0), radius: 4 },
    { ...circle, layerId: "0", id: "second", center: point(1, 0), radius: 4 },
  ];
  history.execute([
    { type: "put-layer", layer: placement },
    { type: "add-many", entities: circles },
    { type: "define-block", blockId: "door", name: "Door", basePoint: point(0, 0), sourceIds: ["first", "second"] },
    { type: "add", entity: instance("ordinary", point(100, 0), 0, 1) },
    { type: "add", entity: instance("coarse-grid", point(1e16, 0), 0, 4) },
  ]);
  const before = history.document;
  assert.throws(() => history.execute({ type: "add", entity: instance("collapse", point(1e16, 0), 0, 1) }),
    /Block instance "collapse".*cannot preserve member geometry/);
  assert.equal(history.document, before);
  const members = projectedEntities(before).at(-1)!.members.map(member => member.entity);
  assert.deepEqual(members.map(item => item.kind === "circle" && item.center.x), [1e16, 1e16 + 4]);
});

test("a distant block base cannot mask distorted local spacing, regardless of member order", () => {
  const first: PrimitiveEntity = { ...circle, id: "first", layerId: "0", center: point(1e8 + 1, 0), radius: 4 };
  const second: PrimitiveEntity = { ...first, id: "second", center: point(1e8 + 2, 0) };
  for (const entities of [[first, second], [second, first]]) {
    const history = new History();
    history.execute([
      { type: "put-layer", layer: placement },
      { type: "add-many", entities },
      { type: "define-block", blockId: "door", name: "Door", basePoint: point(0, 0), sourceIds: ["first", "second"] },
      { type: "add", entity: instance("near", point(100, 0), 0, 1) },
      { type: "add", entity: instance("scaled", point(1e16, 0), 0, 4) },
    ]);
    const before = history.document;
    assert.throws(() => history.execute({ type: "add", entity: instance("distorted", point(1e16, 0), 0, 1) }),
      /Block instance "distorted".*cannot preserve member geometry/);
    assert.equal(history.document, before);
  }
});

test("DXF retains real BLOCK definitions and shared INSERT transforms, and rejects malformed delimiters", () => {
  const history = new History();
  history.execute([
    { type: "put-layer", layer: detail },
    { type: "put-layer", layer: placement },
    { type: "add-many", entities: [line, circle] },
    { type: "define-block", blockId: "door", name: "Door Assembly", basePoint: point(5, 7),
      sourceIds: ["line", "circle"], instanceId: "first" },
    { type: "add", entity: instance("other", point(100, 200), 90, 2) },
  ]);
  const { source } = writeDxf(history.document);
  assert.match(source, /BLOCK_RECORD\n/);
  assert.match(source, /BLOCK\n/);
  assert.equal([...source.matchAll(/\nINSERT\n/g)].length, 2);
  const result = readDxf(source);
  assert.equal(result.document.blocks.length, 1);
  assert.equal(result.document.blocks[0].name, "Door Assembly");
  assert.deepEqual(result.document.blocks[0].basePoint, point(5, 7));
  const [a, b] = result.document.entities;
  assert.equal(a.kind, "insert");
  assert.equal(b.kind, "insert");
  assert.equal(a.blockId, b.blockId);
  const [, projected] = projectedEntities(result.document);
  const [edge, ring] = projected.members.map(member => member.entity);
  assert.equal(edge.kind, "line");
  assert.deepEqual(edge.end, point(100, 208));
  assert.equal(ring.kind, "circle");
  assert.deepEqual(ring.center, point(96, 204));
  assert.equal(ring.radius, 2);
  assert.throws(() => readDxf(source.replace(/\n0\nENDBLK\n/, "\n0\nLINE\n")), /Unclosed DXF block/);
});

test("DXF omits an entire unsupported definition and every dependent insert", () => {
  const history = new History();
  history.execute([
    { type: "add-many", entities: [line, { kind: "dimension", id: "dim", layerId: "0",
      mode: "aligned", start: point(5, 7), end: point(9, 7), placement: point(5, 9), textHeight: 1, fontId: CAD_TEXT_FONT }] },
    { type: "define-block", blockId: "door", name: "Annotated", basePoint: point(5, 7), sourceIds: ["dim"], instanceId: "first" },
  ]);
  const result = writeDxf(history.document);
  assert.ok(result.warnings.some(warning => /Annotated.*1 dependent insert.*omitted.*dimension annotations/.test(warning)));
  const imported = readDxf(result.source).document;
  assert.deepEqual(imported.blocks, []);
  assert.equal(imported.entities.length, 1);
  assert.equal(imported.entities[0].kind, "line");
});

test("DXF cannot merge differently spelled native block names at the name boundary", () => {
  const history = new History();
  history.execute([
    { type: "add", entity: line },
    { type: "define-block", blockId: "door", name: "Door Assembly", basePoint: point(5, 7), sourceIds: ["line"] },
    { type: "define-block", blockId: "padded", name: " Door Assembly ", basePoint: point(5, 7), sourceIds: ["line"] },
    { type: "add-many", entities: [
      { ...instance("exported", point(0, 0), 0, 1), layerId: "0" },
      { ...instance("omitted", point(0, 10), 0, 1), blockId: "padded", layerId: "0" },
    ] },
  ]);
  assert.deepEqual(history.document.blocks.map(block => block.name), ["Door Assembly", " Door Assembly "]);
  const exchange = writeDxf(history.document);
  assert.ok(exchange.warnings.some(warning => warning.includes('" Door Assembly "') && /name/.test(warning)));
  const imported = readDxf(exchange.source).document;
  assert.deepEqual(imported.blocks.map(block => block.name), ["Door Assembly"]);
  assert.equal(imported.entities.filter(item => item.kind === "insert").length, 1);
});
