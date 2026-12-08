import { strict as assert } from "node:assert";
import test from "node:test";
import { History, solidProfileOf, type Entity, type SolidFeature } from "../src/cad.ts";
import type { RevolvedSolid } from "../src/revolve-kernel.ts";
import { maximumSceneTriangles, mergeSolids, solidKey, visibleSolids } from "../src/solid-scene.ts";

const p = (x: number, y: number) => ({ x, y });
const outline = {
  id: "outline", layerId: "0", kind: "polyline", closed: true,
  vertices: [p(5, 0), p(10, 0), p(10, 20), p(5, 20)].map(point => ({ point, bulge: 0 })),
} as Entity;
const bushing = (id: string, layerId = "0", angleDegrees = 360, axisStart = p(0, 0)): SolidFeature => ({
  kind: "revolve", id, layerId, profile: solidProfileOf(outline), axisStart, axisEnd: p(axisStart.x, axisStart.y + 1), angleDegrees,
});

/** A one-triangle stand-in for a kernel result: mesh relative to `origin`, bounds in drawing coordinates. */
function triangle(origin: { x: number; y: number }, local: readonly number[], edgeKey: number): RevolvedSolid {
  const xs = [0, 3, 6].map(index => origin.x + local[index]);
  const ys = [1, 4, 7].map(index => origin.y + local[index]);
  const zs = [2, 5, 8].map(index => local[index]);
  return {
    volume: 1, surfaceArea: 1, centerOfMass: [0, 0, 0],
    bounds: { min: [Math.min(...xs), Math.min(...ys), Math.min(...zs)], max: [Math.max(...xs), Math.max(...ys), Math.max(...zs)] },
    faceCount: 1, edgeCount: 1, triangleCount: 1,
    positions: new Float32Array(local), normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]), edgePoints: new Float32Array(local), edgeGroups: new Int32Array([0, 9, edgeKey]),
  };
}

test("A solid's key names its shape, not its ID or layer", () => {
  assert.equal(solidKey(bushing("a")), solidKey(bushing("b", "other")));
  assert.notEqual(solidKey(bushing("a")), solidKey(bushing("a", "0", 90)));
  assert.notEqual(solidKey(bushing("a")), solidKey(bushing("a", "0", 360, p(1, 0))));
});

test("Only solids on visible layers are shown, in document order, and undo restores them", () => {
  const history = new History();
  history.execute({ type: "put-layer", layer: { id: "hidden", name: "Hidden", color: "#ffffff", visible: true, locked: false } });
  history.execute({ type: "add-solid", solid: bushing("first") });
  history.execute({ type: "add-solid", solid: bushing("second", "hidden", 90) });
  history.execute({ type: "add-solid", solid: bushing("third", "0", 180) });
  assert.deepEqual(visibleSolids(history.document).map(solid => solid.id), ["first", "second", "third"]);
  history.execute({ type: "put-layer", layer: { id: "hidden", name: "Hidden", color: "#ffffff", visible: false, locked: false } });
  assert.deepEqual(visibleSolids(history.document).map(solid => solid.id), ["first", "third"]);
  assert.equal(history.document.solids.length, 3, "hiding a layer does not remove its solid");
  history.undo();
  assert.deepEqual(visibleSolids(history.document).map(solid => solid.id), ["first", "second", "third"]);
});

test("Merged solids keep their drawing positions and their own triangles and edges", () => {
  const first = triangle(p(10, 20), [0, 0, 0, 4, 0, 0, 0, 2, 6], 7);
  const second = triangle(p(30, 20), [0, 0, -2, 4, 0, 0, 0, 8, 0], 9);
  const scene = mergeSolids([{ origin: p(10, 20), solid: first }, { origin: p(30, 20), solid: second }])!;
  // Combined extents are x 10..34, y 20..28, z -2..6.
  assert.deepEqual(scene.origin, [22, 24, 2]);
  assert.equal(scene.triangleCount, 2);
  const drawing = Array.from(scene.geometry.positions, (value, index) => value + scene.origin[index % 3]);
  assert.deepEqual(drawing, [10, 20, 0, 14, 20, 0, 10, 22, 6, 30, 20, -2, 34, 20, 0, 30, 28, 0]);
  assert.deepEqual(Array.from(scene.geometry.indices), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(Array.from(scene.geometry.edgeGroups), [0, 9, 7, 9, 9, 9]);
  assert.deepEqual(Array.from(scene.geometry.edgePoints), Array.from(scene.geometry.positions));
  assert.equal(scene.geometry.normals.length, 18);
  assert.equal(scene.geometry.axis, undefined);
  // The inputs are not altered.
  assert.deepEqual(Array.from(first.positions), [0, 0, 0, 4, 0, 0, 0, 2, 6]);
});

test("Solids far from the drawing origin keep their separation", () => {
  // Single precision cannot hold 1e9 + 3, so the shift must be taken in double precision first.
  const local = [0, 0, 0, 1, 0, 0, 0, 1, 1];
  const scene = mergeSolids([
    { origin: p(1e9, -1e9), solid: triangle(p(1e9, -1e9), local, 1) },
    { origin: p(1e9 + 3, -1e9), solid: triangle(p(1e9 + 3, -1e9), local, 2) },
  ])!;
  const { positions } = scene.geometry;
  for (let index = 0; index < 9; index++) {
    assert.equal(positions[9 + index] - positions[index], index % 3 === 0 ? 3 : 0);
  }
  assert.deepEqual(scene.origin, [1e9 + 2, -1e9 + 0.5, 0.5]);
});

test("An empty scene has no geometry and an oversized scene is refused", () => {
  assert.equal(mergeSolids([]), undefined);
  const large = {
    ...triangle(p(0, 0), [0, 0, 0, 1, 0, 0, 0, 1, 0], 1),
    indices: new Uint32Array(3 * (maximumSceneTriangles / 2 + 1)),
  };
  assert.throws(() => mergeSolids([{ origin: p(0, 0), solid: large }, { origin: p(0, 0), solid: large }]), /display triangles together/);
});
