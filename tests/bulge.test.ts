import assert from "node:assert/strict";
import test from "node:test";
import { bounds, createDocument, History, parseDocument, serializeDocument, snapCandidates, type Entity, type Point } from "../src/cad.ts";
import { readDxf, writeDxf } from "../src/dxf.ts";
import { trimGeometry } from "../src/edge-edits.ts";
import { shapeOutline, svgCurvePath } from "../src/geometry.ts";
import { offsetGeometry } from "../src/offset.ts";
import { plotSvg } from "../src/plot.ts";
import { polylineArcQuadrants, polylineSegments, type Polyline } from "../src/polyline.ts";
import { selectInRegion } from "../src/selection.ts";

const p = (x: number, y: number): Point => ({ x, y });
const shape = (first: number, last = 0, closed = false): Polyline => ({
  kind: "polyline", vertices: [{ point: p(0, 0), bulge: first }, { point: p(10, 0), bulge: last }], closed,
});
const entity = (polyline: Polyline): Entity => ({ ...polyline, id: "curve", layerId: "0" });
function added(polyline: Polyline) {
  const history = new History();
  history.execute({ type: "add", entity: entity(polyline) });
  return history;
}

test("signed bulge geometry keeps source endpoints and evaluates shallow quadrants from the chord", () => {
  for (const bulge of [1, -1, 1e-8, -1e-8, 2, -2]) {
    const input = shape(bulge);
    const [segment] = polylineSegments(input);
    assert.equal(segment.kind, "arc");
    if (segment.kind !== "arc") throw new Error("Expected arc segment.");
    assert.equal(segment.start, input.vertices[0].point);
    assert.equal(segment.end, input.vertices[1].point);
    assert.deepEqual(segment.midpoint, p(5, -bulge * 5));
    assert.ok(polylineArcQuadrants(segment).some(candidate => candidate.parameter === 0.5 && candidate.point.x === 5));
    const extent = bounds([entity(input)])!;
    assert.equal(bulge > 0 ? extent.minY : extent.maxY, -bulge * 5);
    assert.equal(bulge > 0 ? extent.maxY : extent.minY, 0);
    if (Math.abs(bulge) > 1) {
      assert.ok(Math.abs(extent.minX - -1.25) < 1e-12);
      assert.ok(Math.abs(extent.maxX - 11.25) < 1e-12);
    }
  }
  const shallow = added(shape(1e-8)).document;
  assert.deepEqual(selectInRegion(shallow, p(4, -6e-8), p(6, -5.5e-8), "crossing"), []);
  assert.deepEqual(selectInRegion(shallow, p(4, -5.1e-8), p(6, -4.9e-8), "crossing"), ["curve"]);
  assert.ok(snapCandidates(shallow.entities[0]).some(candidate => candidate.mode === "midpoint" && candidate.point.y === -5e-8));
});

test("compound path preserves vertex junctions and standard SVG arc direction/major flags", () => {
  const input: Polyline = {
    kind: "polyline", closed: false, vertices: [
      { point: p(0, 0), bulge: 2 }, { point: p(10, 0), bulge: -1 }, { point: p(15, 0), bulge: 10 },
    ],
  };
  const [outline] = shapeOutline(input);
  assert.equal(outline.kind, "curve-path");
  if (outline.kind !== "curve-path") throw new Error("Expected curve path.");
  assert.equal(svgCurvePath(outline, value => value, 1), "M 0 0 A 6.25 6.25 0 1 0 10 0 A 2.5 2.5 0 0 1 15 0");
  assert.match(plotSvg(added(input).document, 1), /A 6.25 6.25 0 1 0 .* A 2.5 2.5 0 0 1 /);
});

test("native format preserves editable dormant source bulge, activates it on closure, and migrates older straight points", () => {
  const open = shape(0, -1);
  const history = added(open);
  assert.equal(polylineSegments(open)[0].kind, "line");
  assert.equal(parseDocument(serializeDocument(history.document)).version, 20);
  assert.deepEqual(parseDocument(serializeDocument(history.document)).entities[0], history.document.entities[0]);
  history.execute({ type: "edit-geometry", id: "curve", geometry: { ...open, closed: true } });
  assert.equal(polylineSegments({ ...open, closed: true })[1].kind, "arc");
  assert.equal(bounds(history.document.entities)!.minY, -5);
  assert.equal(history.undo(), true);
  assert.equal(history.document.entities[0].kind === "polyline" && history.document.entities[0].closed, false);
  const { blocks: _blocks, mirrorText: _mirrorText, solids: _solids, ...legacyDocument } = createDocument();
  const legacy = { ...legacyDocument, version: 3, entities: [
    { id: "old", layerId: "0", kind: "polyline", points: [p(1.125, -3), p(2.25, 4)], closed: false },
  ] };
  assert.deepEqual(parseDocument(JSON.stringify(legacy)).entities[0], {
    id: "old", layerId: "0", kind: "polyline", vertices: [{ point: p(1.125, -3), bulge: 0 }, { point: p(2.25, 4), bulge: 0 }], closed: false,
  });
  assert.throws(() => parseDocument(JSON.stringify({ ...legacy, version: 4 })), /Unsupported field "points"/);
  assert.throws(() => parseDocument(JSON.stringify({ ...legacy, entities: [{ ...legacy.entities[0], closed: true }] })), /three vertices/);
  assert.throws(() => added(shape(0, 0, true)), /three vertices/);
});

test("DXF vertices carry per-start signed bulges, including a dormant terminal value", () => {
  const original = shape(2, -0.25);
  const { source } = writeDxf(added(original).document);
  assert.match(source, /10\n0\n20\n0\n42\n2\n10\n10\n20\n0\n42\n-0.25/);
  const result = readDxf(source);
  const polyline = result.document.entities[0];
  assert.equal(polyline.kind, "polyline");
  assert.deepEqual(polyline.kind === "polyline" && polyline.vertices, original.vertices);
  assert.equal(result.warnings.length, 0);
  assert.throws(() => readDxf(source.replace("42\n2\n10", "42\n2\n42\n0\n10")), /duplicate vertex group/);
});

test("Trim respects the finite curved boundary, and Offset preserves active and dormant bulges", () => {
  const boundary = shape(1);
  const target = { kind: "line", start: p(5, -10), end: p(5, 10) } as const;
  assert.deepEqual(trimGeometry(target, [boundary], p(5, -8)), [{ kind: "line", start: p(5, -5), end: p(5, 10) }]);
  assert.throws(() => trimGeometry({ ...target, start: p(5, 1) }, [boundary], p(5, 8)), /do not cut/);
  const [offset] = offsetGeometry(boundary, 2, p(5, -4));
  assert.equal(offset.kind, "polyline");
  assert.deepEqual(offset.vertices, [{ point: p(2, 0), bulge: 1 }, { point: p(8, 0), bulge: 0 }]);
  const [shifted] = offsetGeometry(shape(0, 5), 2, p(5, 4));
  assert.equal(shifted.kind, "polyline");
  assert.deepEqual(shifted.kind === "polyline" && shifted.vertices, [{ point: p(0, 2), bulge: 0 }, { point: p(10, 2), bulge: 5 }]);
});

test("rotation and positive uniform scale preserve raw bulge and representable shallow curvature", () => {
  const history = added(shape(1e-8, -0.125));
  history.execute({ type: "rotate", ids: ["curve"], base: p(0, 0), angle: 90 });
  assert.deepEqual(history.document.entities[0], {
    ...entity(shape(1e-8, -0.125)), vertices: [{ point: p(0, 0), bulge: 1e-8 }, { point: p(0, 10), bulge: -0.125 }],
  });
  assert.deepEqual(snapCandidates(history.document.entities[0]).find(snap => snap.mode === "midpoint")?.point, p(5e-8, 5));
  history.execute({ type: "scale", ids: ["curve"], base: p(0, 0), factor: 2 });
  assert.deepEqual(snapCandidates(history.document.entities[0]).find(snap => snap.mode === "midpoint")?.point, p(1e-7, 10));
  const contour = added(shape(1, 1, true)).document;
  assert.deepEqual(bounds(contour.entities), { minX: 0, maxX: 10, minY: -5, maxY: 5 });
  const tiny = added(shape(1e-18)).document;
  assert.ok(snapCandidates(tiny.entities[0]).some(candidate => candidate.mode === "midpoint" && candidate.point.y < 0));
});
