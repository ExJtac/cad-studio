import { strict as assert } from "node:assert";
import test from "node:test";
import { OcctKernel } from "occt-wasm";
import type { Shape } from "../src/cad.ts";
import { cameraBasis, clipMatrix, modelSphere, orbit, viewCamera, zoomAt, type Vec3 } from "../src/orbit.ts";
import { revolveSolid } from "../src/revolve-kernel.ts";
import { planRevolve, RevolveError } from "../src/revolve.ts";

const p = (x: number, y: number) => ({ x, y });
const v = (x: number, y: number, bulge = 0) => ({ point: p(x, y), bulge });
const loop = (...vertices: ReturnType<typeof v>[]): Shape => ({ kind: "polyline", vertices, closed: true });
const yAxis = [p(0, 0), p(0, 1)] as const;
const bushing = loop(v(5, 0), v(10, 0), v(10, 20), v(5, 20));
const near = (actual: number, expected: number, relative = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= relative * Math.abs(expected), `${actual} is not within ${relative} of ${expected}`);
const rejects = (shape: Shape, start: { x: number; y: number }, end: { x: number; y: number }, angle: number, message: RegExp) =>
  assert.throws(() => planRevolve(shape, start, end, angle), error => error instanceof RevolveError && message.test(error.message));

test("Revolve plan predicts closed-form volumes and areas without a kernel", () => {
  const full = planRevolve(bushing, ...yAxis);
  near(full.expectedVolume, 1500 * Math.PI);
  near(full.expectedSurfaceArea, 2 * Math.PI * (5 + 10) * 20 + 2 * Math.PI * (100 - 25));
  assert.equal(full.angleDegrees, 360);
  near(full.reach, 10);
  near(full.length, 20);

  const quarter = planRevolve(bushing, ...yAxis, 90);
  near(quarter.expectedVolume, 375 * Math.PI);
  near(quarter.expectedSurfaceArea, full.expectedSurfaceArea / 4 + 2 * 100);

  const sphere = planRevolve(loop(v(0, -10, 1), v(0, 10)), ...yAxis);
  near(sphere.expectedVolume, 4000 * Math.PI / 3);
  near(sphere.expectedSurfaceArea, 400 * Math.PI);

  const torus = planRevolve({ kind: "circle", center: p(20, 0), radius: 5 }, ...yAxis);
  near(torus.expectedVolume, 2 * Math.PI ** 2 * 20 * 25);
  near(torus.expectedSurfaceArea, 4 * Math.PI ** 2 * 20 * 5);
});

test("Revolve plan does not depend on profile direction, axis direction or drawing position", () => {
  const reference = planRevolve(bushing, ...yAxis, 120);
  const clockwise = planRevolve(loop(v(5, 0), v(5, 20), v(10, 20), v(10, 0)), ...yAxis, 120);
  const reversedAxis = planRevolve(bushing, p(0, 7), p(0, -3), 120);
  const moved = planRevolve(loop(v(900005, 800000), v(900010, 800000), v(900010, 800020), v(900005, 800020)),
    p(900000, 800000), p(900000, 800001), 120);
  for (const plan of [clockwise, reversedAxis, moved]) {
    near(plan.expectedVolume, reference.expectedVolume);
    near(plan.expectedSurfaceArea, reference.expectedSurfaceArea);
  }
  assert.deepEqual(moved.origin, p(900000, 800000));
  assert.ok(moved.profile.kind === "loop" && moved.profile.edges.every(edge => Math.abs(edge.start.x) <= 10 && Math.abs(edge.start.y) <= 20));
});

test("Revolve plan rejects profiles and axes it cannot sweep, with a reason", () => {
  rejects({ kind: "line", start: p(0, 0), end: p(1, 1) }, ...yAxis, 360, /circle or a closed polyline/);
  rejects({ kind: "polyline", vertices: [v(5, 0), v(10, 0), v(10, 20)], closed: false }, ...yAxis, 360, /closed polyline/);
  rejects(loop(v(-5, 0), v(10, 0), v(10, 20), v(-5, 20)), ...yAxis, 360, /axis crosses the profile/);
  rejects({ kind: "circle", center: p(3, 0), radius: 5 }, ...yAxis, 360, /axis crosses the profile/);
  rejects({ kind: "circle", center: p(5, 0), radius: 5 }, ...yAxis, 360, /touches the axis/);
  rejects(loop(v(0, 0, 1), v(10, 0)), p(-5, -5), p(5, -5), 360, /tangent to the axis/);
  rejects(loop(v(1e-8, 0), v(10, 0), v(10, 20)), ...yAxis, 360, /within 0\.000001 of the axis/);
  rejects(bushing, p(1, 1), p(1, 1), 360, /axis points must be distinct/);
  rejects(bushing, p(Number.NaN, 0), p(0, 1), 360, /finite coordinates/);
  for (const angle of [0, -90, 360.5, Number.NaN, Number.POSITIVE_INFINITY]) rejects(bushing, ...yAxis, angle, /sweep angle/);
  // A bow-tie and a fold-back are closed but do not bound one region.
  assert.throws(() => planRevolve(loop(v(5, 0), v(10, 10), v(10, 0), v(5, 10)), ...yAxis), RevolveError);
  assert.throws(() => planRevolve(loop(v(5, 0), v(10, 0), v(7, 0), v(7, 5)), ...yAxis), RevolveError);
});

test("The pinned OpenCascade kernel builds solids that match the analytic predictions", async () => {
  const kernel = await OcctKernel.init();
  const cases: readonly (readonly [string, Shape, { x: number; y: number }, { x: number; y: number }, number, number])[] = [
    ["bushing", bushing, ...yAxis, 360, 4],
    ["half bushing", bushing, ...yAxis, 180, 6],
    ["cylinder with an edge on the axis", loop(v(0, 0), v(10, 0), v(10, 20), v(0, 20)), ...yAxis, 360, 3],
    ["sphere", loop(v(0, -10, 1), v(0, 10)), ...yAxis, 360, 1],
    ["torus", { kind: "circle", center: p(20, 0), radius: 5 }, ...yAxis, 360, 1],
    ["cone with its apex on the axis", loop(v(0, 0), v(10, 10), v(0, 10)), ...yAxis, 360, 2],
    ["rounded slot about an offset axis", loop(v(10, 0), v(20, 0, 1), v(20, 6), v(10, 6, 1)), p(0, -5), p(30, -5), 270, 6],
    ["torus section about an oblique axis", { kind: "circle", center: p(20, 0), radius: 5 }, p(0, 0), p(1, 1), 45, 3],
  ];
  for (const [name, shape, start, end, angle, faces] of cases) {
    const plan = planRevolve(shape, start, end, angle);
    const solid = revolveSolid(kernel, plan);
    near(solid.volume, plan.expectedVolume, 1e-9);
    near(solid.surfaceArea, plan.expectedSurfaceArea, 1e-9);
    assert.equal(solid.faceCount, faces, `${name} face count`);
    assert.equal(solid.triangleCount, solid.indices.length / 3);
    assert.ok(solid.triangleCount > 0 && solid.positions.length === solid.normals.length);
    assert.ok(solid.indices.every(index => index < solid.positions.length / 3), `${name} mesh indices`);
    assert.equal(solid.edgeGroups.length % 3, 0);
    for (let group = 0; group < solid.edgeGroups.length; group += 3) {
      assert.ok(solid.edgeGroups[group] + solid.edgeGroups[group + 1] <= solid.edgePoints.length, `${name} edge ranges`);
    }
    assert.equal(kernel.shapeCount, 0, `${name} leaves no kernel shapes behind`);
  }

  const solid = revolveSolid(kernel, planRevolve(bushing, ...yAxis));
  for (const [actual, expected] of [[solid.centerOfMass[0], 0], [solid.centerOfMass[1], 10], [solid.centerOfMass[2], 0]]) {
    assert.ok(Math.abs(actual - expected) < 1e-9);
  }
  for (const [actual, expected] of [...solid.bounds.min, ...solid.bounds.max].map((value, index) => [value, [-10, 0, -10, 10, 20, 10][index]])) {
    assert.ok(Math.abs(actual - expected) < 1e-6);
  }

  // The mesh is relative to the axis start; measurements are reported in drawing coordinates.
  const moved = revolveSolid(kernel, planRevolve(
    loop(v(900005, 800000), v(900010, 800000), v(900010, 800020), v(900005, 800020)), p(900000, 800000), p(900000, 800001)));
  near(moved.volume, 1500 * Math.PI);
  assert.ok(Math.abs(moved.centerOfMass[0] - 900000) < 1e-6 && Math.abs(moved.centerOfMass[1] - 800010) < 1e-6);
  assert.ok(moved.positions.every(value => Math.abs(value) <= 20.001));
});

test("Orbit camera keeps an orthonormal frame, standard views and a bounded depth range", () => {
  const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  for (const camera of [viewCamera("iso"), orbit(viewCamera("front"), 37, 21), orbit(viewCamera("top"), -200, -500)]) {
    const { right, up, eye } = cameraBasis(camera);
    for (const axis of [right, up, eye]) near(dot(axis, axis), 1, 1e-12);
    for (const [a, b] of [[right, up], [up, eye], [eye, right]]) assert.ok(Math.abs(dot(a, b)) < 1e-12);
    assert.ok(camera.elevation >= -90 && camera.elevation <= 90 && camera.azimuth >= -180 && camera.azimuth < 180);
  }
  const top = cameraBasis(viewCamera("top"));
  for (const [actual, expected] of [[top.right, [1, 0, 0]], [top.up, [0, 1, 0]], [top.eye, [0, 0, 1]]] as const) {
    actual.forEach((value, index) => assert.ok(Math.abs(value - expected[index]) < 1e-12));
  }
  const front = cameraBasis(viewCamera("front"));
  front.up.forEach((value, index) => assert.ok(Math.abs(value - [0, 0, 1][index]) < 1e-12));

  const positions = new Float32Array([-10, 0, -10, 10, 20, 10, 3, 4, 5]);
  const sphere = modelSphere(positions);
  assert.deepEqual(sphere.center, [0, 10, 0]);
  near(sphere.radius, Math.hypot(20, 20, 20) / 2, 1e-12);
  assert.throws(() => modelSphere(new Float32Array(0)), RangeError);

  for (const zoom of [1, 400]) {
    const matrix = clipMatrix({ ...orbit(viewCamera("iso"), 50, -10), zoom }, sphere.center, sphere.radius, 800, 500);
    for (let point = 0; point < positions.length; point += 3) {
      const [x, y, z] = positions.subarray(point, point + 3);
      const clip = [0, 1, 2].map(row => matrix[row] * x + matrix[4 + row] * y + matrix[8 + row] * z + matrix[12 + row]);
      assert.ok(Math.abs(clip[2]) <= 0.5 + 1e-6, "depth stays inside the clip volume");
      if (zoom === 1) assert.ok(Math.abs(clip[0]) <= 1 && Math.abs(clip[1]) <= 1, "the fitted model is on screen");
    }
  }

  const zoomed = zoomAt(viewCamera("iso"), 2, 0.4, -0.2);
  // The model point under the cursor stays under the cursor.
  near((0.4 - zoomed.panX) / zoomed.zoom, 0.4, 1e-12);
  near((-0.2 - zoomed.panY) / zoomed.zoom, -0.2, 1e-12);
  assert.equal(zoomAt(viewCamera("iso"), 1e9).zoom, 400);
});
