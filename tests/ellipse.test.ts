import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { strict as assert } from "node:assert";
import test from "node:test";
import { projectedEntities } from "../src/blocks.ts";
import { History, bounds, parseDocument, serializeDocument, snapCandidates } from "../src/cad.ts";
import { readDxf, writeDxf } from "../src/dxf.ts";
import { ellipseFromAxis, ellipseMidpoint, ellipsePointAt, fullTurn } from "../src/ellipse.ts";
import { plotPdf, plotSvg } from "../src/plot.ts";
import { selectInRegion } from "../src/selection.ts";

const p = (x: number, y: number) => ({ x, y });
const rotated = ellipseFromAxis(p(10, 20), p(14, 23), 2.5);
const quarter = ellipseFromAxis(p(0, 0), p(10, 0), 2, { startDegrees: 0, endDegrees: 90 });
const named = { id: "curve", layerId: "0" };

test("ellipse bounds use world extrema and snaps use local axis quadrants", () => {
  const history = new History();
  const item = { ...rotated, ...named };
  history.execute({ type: "add", entity: item });
  const x = Math.sqrt(18.25);
  const y = Math.sqrt(13);
  assert.deepEqual(bounds([item]), { minX: 10 - x, maxX: 10 + x, minY: 20 - y, maxY: 20 + y });
  const snaps = snapCandidates(item);
  assert.deepEqual(snaps.filter(snap => snap.mode === "quadrant").map(snap => snap.point),
    [p(14, 23), p(8.5, 22), p(6, 17), p(11.5, 18)]);
  assert.ok(snaps.every(snap => snap.mode !== "endpoint" && snap.mode !== "midpoint"));
  assert.deepEqual(selectInRegion(history.document, p(9.9, 19.9), p(10.1, 20.1), "crossing"), []);
  assert.deepEqual(selectInRegion(history.document, p(10 + x, 20), p(10 + x, 24), "crossing"), ["curve"]);
  assert.deepEqual(selectInRegion(history.document, p(10 + x + 4e-15, 20), p(10 + x + 4e-15, 24), "crossing"), []);
});

test("translated partial ellipse retains its analytic interior extremum and finite endpoint", () => {
  const history = new History();
  const arc = ellipseFromAxis(p(1000, 1000), p(1004, 1003), 2.5, { startDegrees: 0, endDegrees: 90 });
  history.execute({ type: "add", entity: { ...arc, ...named } });
  const ymax = 1000 + Math.sqrt(13);
  assert.deepEqual(bounds([arc]), { minX: 998.5, maxX: 1004, minY: 1002, maxY: ymax });
  assert.deepEqual(selectInRegion(history.document, p(1000, ymax), p(1004, ymax), "crossing"), ["curve"]);
  assert.deepEqual(selectInRegion(history.document, p(998.5, 1002), p(998.5, 1002), "crossing"), ["curve"]);
  assert.deepEqual(selectInRegion(history.document, p(999, 996.4), p(1002, 996.4), "crossing"), []);
});

test("elliptical-arc midpoint is half arclength and endpoints are exact", () => {
  const result = ellipseMidpoint(quarter);
  assert.ok(Math.abs(result.x - 5.24096099058) < 1e-10);
  assert.ok(Math.abs(result.y - 1.70331826615) < 1e-10);
  assert.ok(Math.abs(result.x - ellipsePointAt(quarter, 0.5).x) > 1);
  assert.deepEqual(ellipsePointAt(quarter, 0), p(10, 0));
  assert.deepEqual(ellipsePointAt(quarter, 1), p(0, 2));
  assert.equal(snapCandidates({ ...quarter, ...named }).find(snap => snap.mode === "midpoint")?.point.x, result.x);
  assert.deepEqual(ellipseMidpoint({ ...quarter, sweepParameter: Math.PI }), p(0, 2));
});

test("ellipse admission rejects lost minor-axis geometry at a translated center", () => {
  const history = new History();
  const prior = history.document;
  assert.throws(() => history.execute({ type: "add", entity: { ...rotated, ...named, center: p(1e16, 0) } }),
    /axes cannot be represented.*nearer the origin/);
  assert.equal(history.document, prior);
  assert.ok(history.execute({ type: "add", entity: { ...rotated, ...named, center: p(1e16, 0), majorAxis: p(4, 0) } }));
});

test("represented ellipse axes do not excuse a distorted short translated arc chord", () => {
  const history = new History();
  const short = { ...quarter, ...named, ratio: 0.5, startParameter: 1, sweepParameter: 1e-6 };
  assert.ok(history.execute({ type: "add", entity: short }));
  const prior = history.document;
  assert.throws(() => history.execute({ type: "add", entity: { ...short, id: "translated", center: p(1e9, 1e9) } }),
    /cannot retain its chord.*wider parameter sweep/);
  assert.equal(history.document, prior);
});

test("elliptical arcs retain sweep and reversed endpoints through reflection and wrapped DXF", () => {
  const history = new History();
  const wrapped = ellipseFromAxis(p(0, 0), p(10, 0), 2, { startDegrees: 300, endDegrees: 30 });
  history.execute([
    { type: "add", entity: { ...wrapped, ...named } },
    { type: "mirror", copies: [{ id: named.id, newId: "reflected" }], axisStart: p(0, 0), axisEnd: p(0, 5) },
  ]);
  const [, result] = history.document.entities;
  assert.equal(result.kind, "ellipse");
  assert.deepEqual(result.majorAxis, p(-10, 0));
  const expectedEnd = ellipsePointAt(wrapped, 1);
  const actualStart = ellipsePointAt(result, 0);
  assert.ok(Math.hypot(actualStart.x + expectedEnd.x, actualStart.y - expectedEnd.y) < 1e-12);
  assert.equal(result.sweepParameter, wrapped.sweepParameter);
  const source = writeDxf(history.document).source;
  assert.equal([...source.matchAll(/\nELLIPSE\n/g)].length, 2);
  const [roundtrip] = readDxf(source).document.entities;
  assert.equal(roundtrip.kind, "ellipse");
  assert.ok(Math.abs(roundtrip.sweepParameter - Math.PI / 2) < 1e-12);
  assert.deepEqual(parseDocument(serializeDocument(history.document)), history.document);
});

test("ellipse blocks retain analytic model and use vector SVG and PDF paths", async () => {
  const history = new History();
  history.execute([
    { type: "add", entity: { ...rotated, ...named } },
    { type: "define-block", blockId: "oval", name: "Oval", basePoint: p(10, 20), sourceIds: [named.id], instanceId: "first" },
    { type: "edit-geometry", id: "first", geometry: { kind: "insert", blockId: "oval", position: p(0, 0), rotation: 90, scale: 2, handedness: 1 } },
  ]);
  const [group] = projectedEntities(history.document);
  assert.deepEqual(group.members[0].entity, { ...rotated, ...named, center: p(0, 0), majorAxis: p(-6, 8), sweepParameter: fullTurn });
  assert.match(plotSvg(history.document, 1), /A 10 5 [^ ]+ 0 0/);
  const bytes = await plotPdf(history.document, 1);
  assert.ok(new TextDecoder().decode(bytes.slice(0, 5)).startsWith("%PDF-"));
});


test("full ellipse plot controls remain the same after an exactly representable large translation", async () => {
  const create = (x: number) => {
    const history = new History();
    const shape = ellipseFromAxis(p(x, 0), p(x + 4, 0), 2);
    history.execute({ type: "add", entity: { ...shape, ...named } });
    return history.document;
  };
  const draw = async (x: number) => {
    const pdf = await PDFDocument.load(await plotPdf(create(x), 1));
    const contents = pdf.getPage(0).node.Contents();
    assert.ok(contents instanceof PDFArray);
    const stream = pdf.context.lookup(contents.get(0), PDFRawStream);
    return decodePDFRawStream(stream).decode();
  };
  assert.equal(plotSvg(create(0), 1), plotSvg(create(1e16), 1));
  assert.deepEqual(await draw(0), await draw(1e16));
});
