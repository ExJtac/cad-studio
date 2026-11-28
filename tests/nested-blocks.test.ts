import { strict as assert } from "node:assert";
import test from "node:test";
import { maximumExpansionCost } from "../src/block-graph.ts";
import { occurrenceIds, projectedEntities, projectedSnapCandidates, visibleProjectedEntities } from "../src/blocks.ts";
import { createDocument, History, parseDocument, serializeDocument, type BlockDefinition, type BlockInstance, type Entity } from "../src/cad.ts";
import { readDxf, writeDxf } from "../src/dxf.ts";
import { CAD_TEXT_FONT } from "../src/typography.ts";

const p = (x: number, y: number) => ({ x, y });
const line = (id: string, start = p(0, 0), end = p(4, 0)): Entity => ({ kind: "line", id, layerId: "0", start, end });
const reference = (id: string, blockId: string, position = p(0, 0), rotation = 0, scale = 1, layerId = "0"): BlockInstance =>
  ({ kind: "insert", id, layerId, blockId, position, rotation, scale, handedness: 1 });
const definition = (id: string, entities: Entity[], basePoint = p(0, 0)): BlockDefinition => ({ id, name: id, basePoint, entities });
const layer = (id: string) => ({ id, name: id, color: "#abcdef", visible: true, locked: false });

test("nested composition owns linked provenance and one-level Explode keeps the reference", () => {
  const a = definition("A", [line("line/a", p(10, 20), p(12, 20)),
    { kind: "circle", id: "circle", layerId: "Fixtures", center: p(10, 21), radius: 0.5 }], p(10, 20));
  const b = definition("B", [reference("nested/a", "A", p(8, 11), 90, 2)], p(5, 7));
  const base = createDocument();
  const history = new History({ ...base, layers: [...base.layers, layer("Furniture"), layer("Fixtures")],
    blocks: [b, a], entities: [reference("root", "B", p(100, 200), 90, 3, "Furniture")] });
  const prior = history.document;
  const [group] = projectedEntities(prior);
  assert.deepEqual(group.members.map(leaf => occurrenceIds(leaf.path)), [["nested/a", "line/a"], ["nested/a", "circle"]]);
  assert.deepEqual(group.members.map(leaf => leaf.entity), [
    { ...line("line/a", p(88, 209), p(76, 209)), layerId: "Furniture" },
    { kind: "circle", id: "circle", layerId: "Fixtures", center: p(88, 203), radius: 3 },
  ]);
  assert.ok(projectedSnapCandidates(group).some(snap => snap.mode === "insertion" && snap.point.x === 88 && snap.point.y === 209));
  assert.deepEqual(parseDocument(serializeDocument(prior)), prior);
  const dxf = readDxf(writeDxf(prior).source).document;
  assert.deepEqual(dxf.blocks.map(block => block.entities[0].kind), ["insert", "line"]);
  assert.ok(history.explodeEntities(["root"], () => "new-A").changed);
  assert.deepEqual(history.document.entities.find(item => item.id === "new-A"), reference("new-A", "A", p(88, 209), 180, 6, "Furniture"));
  assert.ok(history.undo());
  assert.equal(history.document, prior);
});

test("root-relative geometry remains visible when an intermediate snap and Explode anchor cannot be represented", () => {
  const a = definition("A", [line("a", p(-1, 0), p(3, 0))]);
  const b = definition("B", [reference("a/ref", "A", p(1, 0))]);
  const history = new History({ ...createDocument(), blocks: [a, b], entities: [reference("b", "B", p(1e16, 0))] });
  const prior = history.document;
  const [group] = projectedEntities(prior);
  assert.deepEqual(group.members[0].entity, line("a", p(1e16, 0), p(1e16 + 4, 0)));
  assert.equal(group.insertions[1].representable, false);
  assert.equal(projectedSnapCandidates(group).filter(snap => snap.mode === "insertion").length, 1);
  assert.throws(() => history.explodeEntities(["b"], () => "separate"), /Cannot explode nested instance "a\/ref".*Move the block nearer the origin/);
  assert.equal(history.document, prior);
});

test("unused references are validated and a weighted repeated hierarchy fails before materialization", () => {
  const base = createDocument();
  const chain = [definition("L0", [line("leaf")])];
  for (let i = 1; i <= 22; i++) chain.push(definition(`L${i}`, [
    reference("first", `L${i - 1}`), reference("second", `L${i - 1}`, p(10, 0)),
  ]));
  assert.doesNotThrow(() => new History({ ...base, blocks: chain }));
  assert.throws(() => new History({ ...base, blocks: chain, entities: [reference("fanout", "L22")] }),
    new RegExp(`at least ${maximumExpansionCost + 1} weighted bytes.*${maximumExpansionCost}.*simplify`));
  assert.throws(() => new History({ ...base, blocks: [definition("Missing", [reference("member", "Unlisted")])] }),
    /missing definition "Unlisted"/);
  assert.throws(() => new History({ ...base, blocks: [
    definition("A", [reference("b", "B")]), definition("B", [reference("a", "A")]),
  ] }), /Block reference cycle: A → B → A/);
});

test("hidden ancestors gate nested members and transitive redefinition is atomic on outer layers", () => {
  const base = createDocument();
  const child = definition("A", [line("leaf")]);
  const parent = definition("B", [reference("child", "A", p(5, 0), 0, 1, "Nested")]);
  const grandparent = definition("C", [reference("parent", "B")]);
  const history = new History({ ...base, layers: [...base.layers, layer("Top"), { ...layer("Nested"), visible: false }],
    blocks: [child, parent, grandparent], entities: [reference("root", "C", p(10, 0), 0, 1, "Top"), line("new-leaf", p(0, 0), p(9, 0))] });
  const [group] = projectedEntities(history.document);
  assert.equal(group.members[0].entity.layerId, "Nested");
  assert.equal(group.members[0].visible, false);
  assert.ok(visibleProjectedEntities(history.document).every(group => group.owner.id !== "root"));

  history.execute({ type: "put-layer", layer: { ...layer("Top"), locked: true } });
  const locked = history.document;
  assert.throws(() => history.execute({ type: "redefine-block", blockId: "A", basePoint: p(0, 0), sourceIds: ["new-leaf"] }),
    /Layer "Top".*visible and unlocked/);
  assert.equal(history.document, locked);
  history.execute({ type: "put-layer", layer: layer("Top") });
  assert.ok(history.execute({ type: "redefine-block", blockId: "A", basePoint: p(0, 0), sourceIds: ["new-leaf"] }));
  assert.deepEqual(projectedEntities(history.document)[0].members[0].entity, { ...line("new-leaf", p(15, 0), p(24, 0)), layerId: "Nested" });
});

test("unchanged canonical primitives are shared across revisions but external frozen data is validated", () => {
  const history = new History();
  history.execute({ type: "add", entity: { kind: "text", id: "note", layerId: "0", position: p(0, 0),
    height: 1, text: "A", rotation: 0, handedness: 1, fontId: CAD_TEXT_FONT } });
  const source = history.document.entities[0];
  history.execute({ type: "rename", name: "Updated" });
  assert.equal(history.document.entities[0], source);
  assert.throws(() => history.execute({ type: "add", entity: Object.freeze({ ...source, id: "bad", height: 0 }) }), /Text height must be positive/);
  assert.ok(history.undo());
  assert.equal(history.document.entities[0], source);
});
