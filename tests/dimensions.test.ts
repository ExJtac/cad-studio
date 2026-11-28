import assert from "node:assert/strict";
import test from "node:test";
import { bounds, History, parseDocument, serializeDocument, type Point } from "../src/cad.ts";
import { dimensionFromPoints, dimensionLayout } from "../src/dimensions.ts";
import { writeDxf } from "../src/dxf.ts";
import { plotSvg } from "../src/plot.ts";

const start = { x: 0, y: 0 };
const end = { x: 3, y: 4 };
const placement = { x: 7, y: 8 };
const closePoint = (actual: Point, expected: Point) => {
  assert.ok(Math.abs(actual.x - expected.x) < 1e-12 && Math.abs(actual.y - expected.y) < 1e-12);
};

test("aligned and axis dimensions derive true measurements, projected lines, arrowheads and labels", () => {
  const aligned = dimensionLayout(dimensionFromPoints("aligned", start, end, { x: 0, y: 5 }, 1));
  assert.equal(aligned.measurement, 5);
  assert.equal(aligned.label.text, "5");
  closePoint(aligned.line[0], { x: -2.4, y: 1.8 });
  closePoint(aligned.line[1], { x: 0.6, y: 5.8 });
  assert.deepEqual(aligned.arrows.map(arrow => arrow[0]), aligned.line);
  assert.equal(aligned.extensions.length, 2);
  const horizontal = dimensionLayout(dimensionFromPoints("horizontal", start, end, placement, 1));
  assert.equal(horizontal.measurement, 3);
  assert.deepEqual(horizontal.line, [{ x: 0, y: 8 }, { x: 3, y: 8 }]);
  const vertical = dimensionLayout(dimensionFromPoints("vertical", start, end, placement, 1));
  assert.equal(vertical.measurement, 4);
  assert.deepEqual(vertical.line, [{ x: 7, y: 0 }, { x: 7, y: 4 }]);
});

test("rotating and scaling a linear dimension retains the measurement axis and rolls back degenerate changes", () => {
  const history = new History();
  const shape = dimensionFromPoints("horizontal", start, end, placement, 1);
  history.execute({ type: "add", entity: { ...shape, id: "dim", layerId: "0" } });
  const original = history.document;
  history.execute([
    { type: "rotate", ids: ["dim"], base: start, angle: 90 },
    { type: "scale", ids: ["dim"], base: start, factor: 2 },
  ]);
  const changed = history.document.entities[0];
  assert.equal(changed.kind, "dimension");
  if (changed.kind !== "dimension") throw new Error("Expected dimension.");
  assert.equal(changed.mode, "linear");
  assert.equal(changed.mode === "linear" && changed.angle, 90);
  assert.equal(dimensionLayout(changed).measurement, 6);
  assert.equal(changed.textHeight, 2);
  assert.throws(() => history.execute({
    type: "add", entity: { ...dimensionFromPoints("horizontal", start, { x: 0, y: 4 }, placement, 1), id: "bad", layerId: "0" },
  }), /nonzero projected distance/);
  assert.equal(history.document.entities.length, 1);
  assert.equal(history.undo(), true);
  assert.equal(history.document, original);
});

test("dimensions round-trip natively, plot their annotation and report DXF omission", () => {
  const history = new History();
  const dimension = dimensionFromPoints("horizontal", start, end, placement, 1);
  history.execute({ type: "add", entity: { ...dimension, id: "dim", layerId: "0" } });
  assert.deepEqual(parseDocument(serializeDocument(history.document)), history.document);
  assert.ok(bounds(history.document.entities)!.maxY > 8);
  const svg = plotSvg(history.document, 1);
  assert.ok(svg.includes('<polygon points="') && svg.includes('<path d="M '), "SVG contains arrowheads and label outlines.");
  const exported = writeDxf(history.document);
  assert.doesNotMatch(exported.source, /\nDIMENSION\n/);
  assert.match(exported.warnings.join(" "), /omitted 1 dimension annotation/);
});
