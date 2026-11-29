import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { createDocument, History } from "../src/cad.ts";
import { arcFromAngles, rectangleShape } from "../src/geometry.ts";
import { readDxf, writeDxf } from "../src/dxf.ts";
import { plotPdf, plotSvg } from "../src/plot.ts";

test("DXF preserves supported units, current layer, layer style and precise planar geometry", () => {
  const history = new History(createDocument("Exchange", "in"));
  const layer = { id: "enclosure", name: "Enclosure", color: "#a44581", visible: true, locked: false };
  history.execute([
    { type: "put-layer", layer },
    { type: "activate-layer", id: "enclosure" },
    { type: "add", entity: { id: "one", layerId: "enclosure", ...rectangleShape({ x: -3.25, y: 4 }, { x: 6, y: 8 }) } },
    { type: "put-layer", layer: { ...layer, visible: false, locked: true } },
  ]);
  const exported = writeDxf(history.document);
  const reopened = readDxf(exported.source).document;
  assert.equal(reopened.units, "in");
  const importedLayer = reopened.layers.find(item => item.name === "Enclosure");
  assert.deepEqual(importedLayer, { ...layer, id: reopened.activeLayerId, visible: false, locked: true });
  const importedShape = reopened.entities[0];
  assert.equal(importedShape.kind, "polyline");
  assert.deepEqual(importedShape.kind === "polyline" && importedShape.vertices.map(vertex => vertex.point), [{ x: -3.25, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 8 }, { x: -3.25, y: 8 }]);
  const corrupt = exported.source.replace("0\nENDTAB\n0\nTABLE\n2\nBLOCK_RECORD", "0\nBROKEN\n0\nTABLE\n2\nBLOCK_RECORD");
  assert.throws(() => readDxf(corrupt), /table record/);
  const width = exported.source.replace("90\n4\n70\n1", "90\n4\n70\n1\n43\n1");
  const wide = readDxf(width).document.entities[0];
  assert.ok(wide?.kind === "polyline");
  assert.deepEqual(wide.vertices.map(vertex => vertex.width), Array.from({ length: 4 }, () => ({ start: 1, end: 1 })));
});

test("SVG dimensions and PDF media box match physical units and selected scale", async () => {
  const history = new History(createDocument("Plot", "in"));
  history.execute({
    type: "add",
    entity: { id: "plate", layerId: "0", ...rectangleShape({ x: -3, y: -1 }, { x: 5, y: 3 }) },
  });
  const svg = plotSvg(history.document, 2);
  assert.match(svg, /width="121.6mm" height="70.8mm"/);
  assert.match(svg, /<polygon points="10,60.8 111.6,60.8 111.6,10 10,10"/);
  const pdf = await PDFDocument.load(await plotPdf(history.document, 2));
  const size = pdf.getPage(0).getSize();
  assert.ok(Math.abs(size.width - 121.6 * 72 / 25.4) < 1e-8);
  assert.ok(Math.abs(size.height - 70.8 * 72 / 25.4) < 1e-8);
  assert.throws(() => plotSvg(history.document, 0), /Scale denominator/);
  assert.throws(() => plotSvg(createDocument(), 1), /no visible geometry/);
  await assert.rejects(() => plotPdf(history.document, 0.001), /200 inches/);
});

test("arcs write DXF ARC and retain canonical sweep after reimport", () => {
  const history = new History();
  const arc = arcFromAngles({ x: -2, y: 4 }, 9, 350, 20);
  history.execute({ type: "add", entity: { ...arc, id: "A", layerId: "0" } });
  const { source } = writeDxf(history.document);
  assert.match(source, /AcDbArc\n50\n350\n51\n20/);
  const [entity] = readDxf(source).document.entities;
  assert.deepEqual({ ...entity, id: "A" }, { ...arc, id: "A", layerId: "0" });
  assert.match(plotSvg(history.document, 1), / A 9 9 0 0 0 /);
});
