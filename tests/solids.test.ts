import { strict as assert } from "node:assert";
import test from "node:test";
import {
  History, createDocument, parseDocument, serializeDocument, solidProfileOf, validateDocument,
  type Entity, type SolidFeature,
} from "../src/cad.ts";
import { writeDxf } from "../src/dxf.ts";
import { planRevolve } from "../src/revolve.ts";

const p = (x: number, y: number) => ({ x, y });
const v = (x: number, y: number, bulge = 0) => ({ point: p(x, y), bulge });
const wide = (x: number, y: number) => ({ ...v(x, y), width: { start: 2, end: 2 } });
const outline = {
  id: "outline", layerId: "0", kind: "polyline", closed: true,
  vertices: [wide(5, 0), wide(10, 0), wide(10, 20), wide(5, 20)],
} as Entity;
const bushing = (id = "bushing", angleDegrees = 360): SolidFeature => ({
  kind: "revolve", id, layerId: "0", profile: solidProfileOf(outline), axisStart: p(0, 0), axisEnd: p(0, 1), angleDegrees,
});
const near = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.abs(expected), `${actual} is not within 1e-9 of ${expected}`);

test("A solid is added, undone and redone as one document change", () => {
  const history = new History();
  const empty = history.document;
  assert.deepEqual(empty.solids, []);
  assert.equal(history.execute({ type: "add-solid", solid: bushing() }), true);
  assert.deepEqual(history.document.solids.map(item => item.id), ["bushing"]);
  assert.equal(history.document.entities.length, 0, "adding a solid does not add or change entities");
  assert.equal(history.undoDepth, 1);

  assert.equal(history.undo(), true);
  assert.equal(history.document, empty);
  assert.equal(history.redo(), true);
  assert.deepEqual(history.document.solids, [bushing()]);

  assert.equal(history.execute({ type: "delete-solid", ids: ["bushing"] }), true);
  assert.deepEqual(history.document.solids, []);
  assert.equal(history.undo(), true);
  assert.deepEqual(history.document.solids, [bushing()]);
  assert.equal(history.execute({ type: "delete-solid", ids: [] }), false, "an empty deletion is not a change");
});

test("A stored solid keeps its own profile copy, without width or identity", () => {
  const history = new History();
  history.execute([{ type: "add", entity: outline }, { type: "add-solid", solid: bushing() }]);
  const stored = history.document.solids[0];
  assert.deepEqual(Object.keys(stored.profile).sort(), ["closed", "kind", "vertices"]);
  assert.ok(stored.profile.kind === "polyline" && stored.profile.vertices.every(vertex => Object.keys(vertex).sort().join() === "bulge,point"));
  const before = planRevolve(stored.profile, stored.axisStart, stored.axisEnd, stored.angleDegrees);
  near(before.expectedVolume, 1500 * Math.PI);

  // Removing the source entity leaves the solid and its geometry as they were.
  history.execute({ type: "delete", ids: ["outline"] });
  assert.deepEqual(history.document.solids[0], stored);
  assert.deepEqual(solidProfileOf({ kind: "circle", center: p(20, 0), radius: 5 }), { kind: "circle", center: p(20, 0), radius: 5 });
  assert.throws(() => solidProfileOf({ kind: "line", start: p(0, 0), end: p(1, 1) }), /circle or a closed polyline/);
  assert.throws(() => solidProfileOf({ kind: "polyline", closed: false, vertices: [v(5, 0), v(10, 0), v(10, 20)] }), /must be closed/);
});

test("Native save and reopen keep solids exactly; older files open with none", () => {
  const history = new History(createDocument("Bushing", "mm"));
  history.execute([
    { type: "add-solid", solid: bushing("full") },
    { type: "add-solid", solid: bushing("quarter", 90) },
    { type: "add-solid", solid: { ...bushing("ring"), profile: { kind: "circle", center: p(20, 0), radius: 5 } } },
  ]);
  assert.equal(history.document.version, 20);
  const source = serializeDocument(history.document);
  const reopened = parseDocument(source);
  assert.equal(reopened.version, 20);
  assert.deepEqual(reopened, history.document);
  assert.equal(serializeDocument(reopened), source);
  // Only the definition is stored: no mesh, volume or other derived data reaches the file.
  assert.deepEqual(Object.keys(JSON.parse(source).solids[0]).sort(),
    ["angleDegrees", "axisEnd", "axisStart", "id", "kind", "layerId", "profile"]);
  for (const solid of reopened.solids) planRevolve(solid.profile, solid.axisStart, solid.axisEnd, solid.angleDegrees);

  const raw = JSON.parse(source);
  const { solids: _omitted, ...withoutSolids } = raw;
  const legacy = parseDocument(JSON.stringify({ ...withoutSolids, version: 19 }));
  assert.deepEqual(legacy.solids, []);
  assert.equal(legacy.version, 20);
  assert.throws(() => parseDocument(JSON.stringify({ ...raw, version: 19 })), /Unsupported field "solids"/);
  assert.throws(() => parseDocument(JSON.stringify(withoutSolids)), /solid list/i);
});

test("An unbuildable or inconsistent solid is rejected on load and the open drawing is unchanged", () => {
  const good = JSON.parse(serializeDocument(new History().document));
  const withSolid = (solid: unknown, more: object = {}) => JSON.stringify({ ...good, ...more, solids: [solid] });
  const fails = (solid: unknown, message: RegExp, more?: object) => assert.throws(() => parseDocument(withSolid(solid, more)), message);

  fails({ ...bushing(), axisEnd: p(0, 0) }, /Solid "bushing" cannot be rebuilt.*axis points must be distinct/);
  fails({ ...bushing(), axisStart: p(7, 0), axisEnd: p(7, 1) }, /cannot be rebuilt.*axis crosses the profile/);
  fails({ ...bushing(), angleDegrees: 0 }, /cannot be rebuilt.*sweep angle/);
  fails({ ...bushing(), angleDegrees: 400 }, /cannot be rebuilt.*sweep angle/);
  fails({ ...bushing(), layerId: "missing" }, /missing layer/);
  fails({ ...bushing(), kind: "extrude" }, /Unsupported solid kind/);
  fails({ ...bushing(), volume: 1 }, /Unsupported field "volume"/);
  fails({ ...bushing(), profile: { kind: "polyline", closed: false, vertices: [v(5, 0), v(10, 0), v(10, 20)] } }, /must be closed/);
  fails({ ...bushing(), profile: { kind: "line", start: p(0, 0), end: p(1, 1) } }, /circle or a closed polyline/);
  fails({ ...bushing(), profile: { kind: "circle", center: p(20, 0), radius: 5, width: 1 } }, /Unsupported field "width"/);
  fails({ ...bushing(), axisStart: { x: null, y: 0 } }, /./);
  assert.throws(() => parseDocument(JSON.stringify({ ...good, solids: [bushing(), bushing()] })), /Duplicate solid ID/);
  assert.throws(() => parseDocument(JSON.stringify({ ...good, entities: [{ ...outline, id: "bushing" }], solids: [bushing()] })),
    /solid and an entity share an ID/);

  const history = new History();
  history.execute({ type: "add-solid", solid: bushing() });
  const before = history.document;
  const depth = history.undoDepth;
  const refused = (command: Parameters<History["execute"]>[0], message: RegExp) => {
    assert.throws(() => history.execute(command), message);
    assert.equal(history.document, before);
    assert.equal(history.undoDepth, depth);
  };
  refused({ type: "add-solid", solid: bushing() }, /Duplicate solid ID/);
  refused({ type: "add-solid", solid: { ...bushing("bad"), angleDegrees: -1 } }, /cannot be rebuilt/);
  refused({ type: "add-solid", solid: { ...bushing("lost"), layerId: "missing" } }, /./);
  refused({ type: "add", entity: { ...outline, id: "bushing" } }, /solid and an entity share an ID/);
  refused({ type: "delete-solid", ids: ["absent"] }, /Solid "absent" does not exist/);
  // A batch that fails part-way changes nothing.
  refused([{ type: "add-solid", solid: bushing("second") }, { type: "delete-solid", ids: ["absent"] }], /does not exist/);
});

test("Solids on a locked or hidden layer cannot be added or deleted", () => {
  const history = new History();
  history.execute([
    { type: "put-layer", layer: { id: "parts", name: "Parts", color: "#ffffff", visible: true, locked: false } },
    { type: "add-solid", solid: { ...bushing(), layerId: "parts" } },
    { type: "put-layer", layer: { id: "parts", name: "Parts", color: "#ffffff", visible: true, locked: true } },
  ]);
  const before = history.document;
  assert.throws(() => history.execute({ type: "delete-solid", ids: ["bushing"] }), /visible and unlocked/);
  assert.throws(() => history.execute({ type: "add-solid", solid: { ...bushing("other"), layerId: "parts" } }), /visible and unlocked/);
  assert.equal(history.document, before);
  assert.deepEqual(validateDocument(before).solids.map(item => item.layerId), ["parts"]);
});

test("DXF export reports stored solids it leaves out", () => {
  const history = new History();
  history.execute({ type: "add", entity: outline });
  assert.ok(!writeDxf(history.document).warnings.some(warning => /solid/i.test(warning)));
  history.execute({ type: "add-solid", solid: bushing() });
  const one = writeDxf(history.document);
  assert.ok(one.warnings.includes("DXF export omitted 1 stored solid. This export writes planar geometry only. Native save retains it."));
  assert.ok(!/3DSOLID|ACIS/.test(one.source));
  history.execute({ type: "add-solid", solid: bushing("second", 90) });
  assert.ok(writeDxf(history.document).warnings.some(warning => warning.startsWith("DXF export omitted 2 stored solids.")));
});
