import { strict as assert } from "node:assert";
import test from "node:test";
import { History } from "../src/cad.ts";
import { polylineCornerGeometry } from "../src/polyline-corner.ts";
import { polylineSegments, straightPolyline } from "../src/polyline.ts";

const point = (x: number, y: number) => ({ x, y });
const fillet = (radius: number) => ({ kind: "fillet" as const, radius });

test("mixed polyline retains existing curve and dormant bulge while preserving signed, tangent join", () => {
  const outline = straightPolyline([point(0, 0), point(10, 0), point(10, 10), point(20, 10)], false);
  const polyline = { ...outline, vertices: outline.vertices.map((item, i) => ({ ...item, bulge: i === 0 ? 0.5 : i === 3 ? 2 : 0 })) };
  const result = polylineCornerGeometry(polyline, fillet(2), "all");
  assert.deepEqual(result.applied, [3]);
  assert.deepEqual(result.skipped.map(item => item.vertex), [2]);
  assert.equal(result.polyline.vertices[0], polyline.vertices[0]);
  assert.equal(result.polyline.vertices.at(-1), polyline.vertices.at(-1));
  const join = polylineSegments(result.polyline)[2];
  assert.equal(join.kind, "arc");
  assert.deepEqual(join.start, point(10, 8));
  assert.deepEqual(join.end, point(12, 10));
  assert.ok(join.bulge < 0 && Math.abs(join.arc.radius - 2) < 1e-12);
});

test("touching setbacks skip both, with no order-dependent fallback", () => {
  const polygon = straightPolyline([point(0, 0), point(10, 0), point(10, 10), point(0, 10)], true);
  const result = polylineCornerGeometry(polygon, fillet(5), "all");
  assert.equal(result.polyline, polygon);
  assert.deepEqual(result.applied, []);
  assert.deepEqual(result.skipped.map(item => item.vertex), [1, 2, 3, 4]);
  assert.ok(result.skipped.every(item => /touch or overlap/.test(item.reason)));
  const separate = polylineCornerGeometry(polygon, fillet(5), "all", false);
  assert.equal(separate.polyline, polygon);
  assert.deepEqual(separate.applied, [1, 2, 3, 4]);
  assert.equal(separate.joins.length, 4);
  assert.deepEqual(separate.skipped, []);
});

test("No Trim joins share one history action and duplicate join IDs roll back", () => {
  const history = new History();
  const source = { ...straightPolyline([point(0, 0), point(10, 0), point(10, 10), point(20, 10)], false), id: "p", layerId: "0" };
  history.execute({ type: "add", entity: source });
  const before = history.document;
  assert.throws(() => history.applyPolylineCorners("p", fillet(2), "all", false, () => "same"), /Duplicate entity ID/);
  assert.equal(history.document, before);
  let id = 0;
  const result = history.applyPolylineCorners("p", fillet(2), "all", false, () => `join-${++id}`);
  assert.deepEqual(result.applied, [2, 3]);
  assert.deepEqual(history.document.entities[0], before.entities[0]);
  assert.equal(history.document.entities.length, 3);
  assert.ok(history.undo());
  assert.equal(history.document, before);
  assert.equal(history.applyPolylineCorners("p", fillet(0), "all", true, () => assert.fail("No join is needed")).changed, false);
  assert.ok(history.canRedo);
});

test("shallow fillets retain requested radius across the signed sweep", () => {
  for (const angle of [1e-8, 1e-10, -1e-8, -1e-10]) {
    const radians = angle * (Math.PI / 180);
    const source = straightPolyline([point(-10, 0), point(0, 0), point(10 * Math.cos(radians), 10 * Math.sin(radians))], false);
    const result = polylineCornerGeometry(source, fillet(2), 2);
    assert.deepEqual(result.applied, [2]);
    const join = polylineSegments(result.polyline)[1];
    assert.equal(join.kind, "arc");
    assert.equal(Math.sign(join.bulge), Math.sign(angle));
    assert.ok(Math.abs(join.arc.radius - 2) < 1e-10, `actual radius ${join.arc.radius}`);
  }
});

test("rounded span accepts either endpoint and supports resize, removal, and No Trim", () => {
  const path = straightPolyline([point(0, 0), point(8, 0), point(10, 2), point(10, 10)], false);
  const rounded = { ...path, vertices: path.vertices.map((vertex, index) => ({
    ...vertex, bulge: index === 1 ? Math.tan(Math.PI / 8) : index === 3 ? -2 : 0,
  })) };
  const result = polylineCornerGeometry(rounded, fillet(3), 3);
  assert.deepEqual(result.applied, [2]);
  assert.deepEqual(result.polyline.vertices.map(vertex => vertex.point), [point(0, 0), point(7, 0), point(10, 3), point(10, 10)]);
  assert.equal(result.polyline.vertices[3], rounded.vertices[3]);
  assert.equal(polylineCornerGeometry(rounded, fillet(2), 2).polyline, rounded);

  const sharp = polylineCornerGeometry(rounded, fillet(0), "all");
  assert.deepEqual(sharp.applied, [2]);
  assert.deepEqual(sharp.polyline.vertices, [rounded.vertices[0], { point: point(10, 0), bulge: 0 }, rounded.vertices[3]]);

  const separate = polylineCornerGeometry(rounded, fillet(1), "all", false);
  assert.equal(separate.polyline, rounded);
  assert.deepEqual(separate.joins, [{ kind: "arc", center: point(9, 1), radius: 1, startAngle: 270, sweepAngle: 90 }]);
  assert.equal(polylineCornerGeometry(rounded, fillet(0), "all", false).joins.length, 0);
});

test("removing a closed seam fillet consumes only that wrapping span", () => {
  const path = straightPolyline([point(10, 2), point(10, 10), point(0, 10), point(0, 0), point(8, 0)], true);
  const rounded = { ...path, vertices: path.vertices.map((vertex, index) => ({
    ...vertex, bulge: index === 4 ? Math.tan(Math.PI / 8) : 0,
  })) };
  const result = polylineCornerGeometry(rounded, fillet(0), 1);
  assert.deepEqual(result.applied, [5]);
  assert.deepEqual(result.polyline.vertices, [...rounded.vertices.slice(1, 4), { point: point(10, 0), bulge: 0 }]);
  assert.equal(result.polyline.closed, true);
});
