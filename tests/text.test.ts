import assert from "node:assert/strict";
import test from "node:test";
import { bounds, History, parseDocument, serializeDocument, snapCandidates, type Entity } from "../src/cad.ts";
import { parsePoint, tokenizeCommand } from "../src/command-input.ts";
import { readDxf, writeDxf } from "../src/dxf.ts";
import { plotSvg } from "../src/plot.ts";
import { CAD_TEXT_FONT } from "../src/typography.ts";

const label: Entity = {
  kind: "text", id: "label", layerId: "0", position: { x: 5, y: 7 },
  height: 10, rotation: 0, handedness: 1, fontId: CAD_TEXT_FONT, text: "H",
};

test("quoted command tokens retain Unicode, inner punctuation and leading or trailing spaces", () => {
  const [, position, height, angle, content] = tokenizeCommand('  text 5, 7 10 90 "  Panel, \\"A\\" ΩЯ  "');
  assert.deepEqual(parsePoint(position.value), { x: 5, y: 7 });
  assert.equal(height.value, "10");
  assert.equal(angle.value, "90");
  assert.deepEqual(content, { quoted: true, value: '  Panel, "A" ΩЯ  ' });
  assert.throws(() => tokenizeCommand('textedit "unclosed'), /double quotes/);
  assert.throws(() => tokenizeCommand('textedit "\\k"'), /Invalid escape/);
});

test("text cap height, baseline, rotation, selection edits and rollback share model geometry", () => {
  const history = new History();
  history.execute({ type: "add", entity: label });
  const initial = history.document;
  const extent = bounds(initial.entities)!;
  assert.equal(extent.minY, 7);
  assert.equal(extent.maxY, 17);
  assert.deepEqual(snapCandidates(initial.entities[0]), [{ mode: "insertion", point: { x: 5, y: 7 } }]);
  history.execute({ type: "rotate", ids: ["label"], base: { x: 5, y: 7 }, angle: 90 });
  const rotated = bounds(history.document.entities)!;
  assert.equal(rotated.minX, -5);
  assert.equal(rotated.maxX, 5);
  history.execute({ type: "edit-geometry", id: "label", geometry: { ...label, rotation: 90, text: "    H  " } });
  assert.ok(bounds(history.document.entities)!.minY > rotated.minY);
  const beforeFailure = history.document;
  for (const text of ["line\nbreak", "日本語", "مرحبا", "🙂", " "]) {
    assert.throws(() => history.execute({ type: "edit-geometry", id: "label", geometry: { ...label, rotation: 90, text } }), /Text|text/);
    assert.equal(history.document, beforeFailure);
  }
  assert.equal(history.undo(), true);
  assert.deepEqual(parseDocument(serializeDocument(history.document)), history.document);
});

test("native and DXF retain direct text content while DXF reports unsafe text controls", () => {
  const history = new History();
  const content = '  Déjà "Ω" Я  ';
  history.execute({ type: "add", entity: { ...label, text: content, rotation: 67.5 } });
  const svg = plotSvg(history.document, 1);
  assert.ok(svg.includes('<path d="M ') && svg.includes(" Q "), "SVG text contains vector contours.");
  const { source } = writeDxf(history.document);
  assert.ok(source.includes(`\n1\n${content}\n50\n67.5\n`));
  const imported = readDxf(source);
  assert.deepEqual({ ...imported.document.entities[0], id: "label" }, { ...label, text: content, rotation: 67.5 });
  assert.match(imported.warnings.join(" "), /Source font metrics/);
  const legacy = readDxf(source.replace("AC1021", "AC1015"));
  assert.equal(legacy.document.entities.length, 0);
  assert.match(legacy.warnings.join(" "), /non-ASCII TEXT/);
  const withControl = readDxf(source.replace(content, "GAP %%p0.5"));
  assert.equal(withControl.document.entities.length, 0);
  assert.match(withControl.warnings.join(" "), /control sequences/);
  history.execute({ type: "edit-geometry", id: "label", geometry: { ...label, rotation: 67.5, text: "GAP %%p0.5" } });
  const omitted = writeDxf(history.document);
  assert.doesNotMatch(omitted.source, /GAP/);
  assert.match(omitted.warnings.join(" "), /text was omitted/);
});
