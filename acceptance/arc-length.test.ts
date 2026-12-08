import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument, validateDocument } from '../src/cad.ts';
import { arcLengthDimensionFromSource, dimensionLayout } from '../src/dimensions.ts';
import { selectInRegion } from '../src/selection.ts';

const p = (x: number, y: number) => ({ x, y });
const near = (actual: number, expected: number, tolerance = 1e-8) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
};
const source = { kind: 'arc' as const, center: p(0, 0), radius: 10, startAngle: 0, signedSweepAngle: 90 };

test('full and partial source length are independent of displayed radius', () => {
  for (const [span, expected, sweep] of [
    [{ start: 0, end: 1 }, 5 * Math.PI, 90],
    [{ start: .25, end: .75 }, 2.5 * Math.PI, 45],
  ] as const) {
    const dimension = arcLengthDimensionFromSource(source, p(20, 0), 1, span);
    const layout = dimensionLayout(dimension);
    assert.equal(layout.kind, 'span');
    near(layout.measurement, expected);
    assert.equal(layout.measurementUnit, 'drawing');
    assert.equal(layout.dimensionLine.kind, 'arc');
    if (layout.dimensionLine.kind === 'arc') {
      near(layout.dimensionLine.radius, 20);
      near(layout.dimensionLine.sweepAngle, sweep);
    }
    assert.deepEqual(dimension.source, source);
    assert.deepEqual(dimension.span, span);
  }
});

test('signed minor and major bulge source length uses analytic radius and sweep', () => {
  for (const [bulge, degrees] of [[.5, 106.26020470831197], [-.5, 106.26020470831197], [2, 253.73979529168807], [-2, 253.73979529168807]] as const) {
    const curve = { kind: 'polyline-arc' as const, start: p(0, 0), end: p(10, 0), bulge };
    const dimension = arcLengthDimensionFromSource(curve, p(20, 20), 1);
    near(dimensionLayout(dimension).measurement, 6.25 * degrees * Math.PI / 180);
    assert.deepEqual(dimension.source, curve);
  }
});

test('source snapshot survives source edits and deletion with undo', () => {
  const h = new History();
  h.execute({ type: 'add', entity: { kind: 'arc', id: 'source', layerId: '0', center: p(0, 0), radius: 10, startAngle: 0, sweepAngle: 90 } });
  h.execute({ type: 'add', entity: { ...arcLengthDimensionFromSource(source, p(20, 20), 1), id: 'dimension', layerId: '0' } });
  const snapshot = h.document.entities.find(entity => entity.id === 'dimension');
  h.execute({ type: 'edit-geometry', id: 'source', geometry: { kind: 'arc', center: p(3, 4), radius: 5, startAngle: 20, sweepAngle: 40 } });
  assert.deepEqual(h.document.entities.find(entity => entity.id === 'dimension'), snapshot);
  h.execute({ type: 'delete', ids: ['source'] });
  assert.deepEqual(h.document.entities.find(entity => entity.id === 'dimension'), snapshot);
  h.undo(); h.undo();
  assert.deepEqual(h.document.entities.find(entity => entity.id === 'dimension'), snapshot);
});

test('invalid spans refuse atomically and preserve redo', () => {
  const h = new History(); h.execute({ type: 'rename', name: 'changed' }); h.undo();
  const before = h.document, revision = h.revision;
  for (const span of [{ start: 0, end: 0 }, { start: .8, end: .2 }, { start: -1, end: .5 }, { start: 0, end: 2 }, { start: 0, end: Infinity }]) {
    assert.throws(() => h.execute({ type: 'add', entity: { ...arcLengthDimensionFromSource(source, p(20, 20), 1, span), id: 'bad', layerId: '0' } }));
    assert.equal(h.document, before); assert.equal(h.revision, revision); assert.equal(h.canRedo, true);
  }
});

test('actual displayed arc is selectable where its chord is absent', () => {
  const h = new History();
  h.execute({ type: 'add', entity: { ...arcLengthDimensionFromSource(source, p(10, 10), 1), id: 'arc-length', layerId: '0' } });
  assert.deepEqual(selectInRegion(h.document, p(9.95, 9.95), p(10.05, 10.05), 'crossing'), ['arc-length']);
  assert.deepEqual(selectInRegion(h.document, p(7, 7), p(7.05, 7.05), 'crossing'), []);
});

test('genuine v14 fixture and original DWG report migrate unchanged', () => {
  const old = JSON.parse(readFileSync('acceptance/fixtures/m26-produced-v14.cadstudio', 'utf8'));
  const drawing = parseDocument(JSON.stringify(old));
  assert.equal(drawing.version, 20);
  assert.deepEqual(JSON.parse(JSON.stringify(drawing.dwgImport)), old.dwgImport);
  assert.deepEqual(drawing.entities, old.entities);
  assert.deepEqual(drawing.layers, old.layers);
  assert.equal(drawing.units, old.units);
  assert.deepEqual(parseDocument(serializeDocument(drawing)), drawing);
});

test('arc length symbol modes retain same numeric measurement and owned cap ink', () => {
  const sourceAtTop = { ...source, startAngle: 45 };
  const layouts = ['before', 'above', 'none'].map(symbol =>
    dimensionLayout(arcLengthDimensionFromSource(sourceAtTop, p(0, 20), 2, { start: 0, end: 1 }, symbol as 'before' | 'above' | 'none')),
  );
  for (const layout of layouts) near(layout.measurement, 5 * Math.PI);
  assert.equal(layouts[0].label.text, layouts[1].label.text);
  assert.ok(layouts[0].label.text.startsWith('⌒'));
  assert.equal(layouts[2].label.text, layouts[0].label.text.slice(1));
  assert.equal(layouts[0].label.paths.length, layouts[2].label.paths.length + 1);
  assert.equal(layouts[1].label.paths.length, layouts[2].label.paths.length + 1);
  const before = layouts[0].label.paths[0].bbox;
  const above = layouts[1].label.paths[0].bbox;
  assert.ok((above.minY + above.maxY) / 2 > (before.minY + before.maxY) / 2);
});

test('finite-source partial picks project independently and retain directed traversal', async () => {
  const { arcLengthParameterAtPick } = await import('../src/curve-projection.ts');
  for (const [directed, firstAngle, secondAngle] of [
    [source, 22.5, 67.5],
    [{ ...source, startAngle: 90, signedSweepAngle: -90 }, 67.5, 22.5],
  ] as const) {
    const point = (angle: number) => p(20 * Math.cos(angle * Math.PI / 180), 20 * Math.sin(angle * Math.PI / 180));
    near(arcLengthParameterAtPick(directed, point(firstAngle)).parameter, .25);
    near(arcLengthParameterAtPick(directed, point(secondAngle)).parameter, .75);
    assert.throws(() => arcLengthParameterAtPick(directed, p(0, 0)), /ambiguous/i);
  }
});

test('reflected nested partial arc length preserves physical span and scales source measurement', async () => {
  const { projectedEntities } = await import('../src/blocks.ts');
  const h = new History();
  const original = arcLengthDimensionFromSource(source, p(20, 20), 1, { start: .25, end: .75 });
  h.execute({ type: 'add', entity: { ...original, id: 'd', layerId: '0' } });
  h.execute({ type: 'define-block', blockId: 'inner', name: 'Inner', basePoint: p(0, 0), sourceIds: ['d'] });
  h.execute({ type: 'add', entity: { kind: 'insert', id: 'nested', layerId: '0', blockId: 'inner', position: p(10, 20), rotation: 90, scale: 2, handedness: -1 } });
  h.execute({ type: 'define-block', blockId: 'outer', name: 'Outer', basePoint: p(0, 0), sourceIds: ['nested'] });
  h.execute({ type: 'add', entity: { kind: 'insert', id: 'top', layerId: '0', blockId: 'outer', position: p(100, 200), rotation: 0, scale: 1, handedness: 1 } });
  const leaf = projectedEntities(h.document).find(group => group.owner.id === 'top')!.members[0].entity;
  assert.ok(leaf.kind === 'dimension' && leaf.mode === 'arc-length' && leaf.source.kind === 'arc');
  near(leaf.source.center.x, 110); near(leaf.source.center.y, 220); near(leaf.source.radius, 20);
  near(leaf.source.startAngle, 90); near(leaf.source.signedSweepAngle, -90);
  assert.deepEqual(leaf.span, { start: .25, end: .75 });
  const before = dimensionLayout(leaf); near(before.measurement, 5 * Math.PI);
  assert.equal(before.kind, 'span'); assert.equal(before.dimensionLine.kind, 'arc');
  if (before.dimensionLine.kind === 'arc') { near(before.dimensionLine.startAngle, 22.5); near(before.dimensionLine.sweepAngle, 45); }
  let id = 0; const result = h.explodeEntities(['top'], () => `piece-${++id}`);
  const after = projectedEntities(h.document).find(group => group.owner.id === result.pieceIds[0])!.members[0].entity;
  assert.ok(after.kind === 'dimension'); assert.deepEqual(dimensionLayout(after), before);
});

test('translated oblique bulge accepts its own finite-source point but refuses clear off-source point', async () => {
  const { arcLengthParameterAtPick } = await import('../src/curve-projection.ts');
  const curve = { kind: 'polyline-arc' as const, start: p(1e6, -1e6), end: p(1e6 + 12, -1e6 + 16), bulge: -10 };
  const known = p(999932.2304228883, -999999.4845397982);
  const actual = arcLengthParameterAtPick(curve, known, true);
  near(actual.parameter, .25, 1e-8);
  assert.throws(() => arcLengthParameterAtPick(curve, p(known.x, known.y + .01), true), /source|point|arc/i);
});

test('translated tiny partial source chord preserves geometry or explicitly refuses', () => {
  const span = { start: .25, end: .2500001 };
  const expectedChord = 20 * Math.sin((Math.PI / 2) * (span.end - span.start) / 2);
  for (const offset of [0, 1e9]) {
    const arc = { kind: 'arc' as const, center: p(offset, offset), radius: 10, startAngle: 0, signedSweepAngle: 90 };
    let dimension: ReturnType<typeof arcLengthDimensionFromSource>;
    try {
      dimension = arcLengthDimensionFromSource(arc, p(offset + 1e9, offset), 100, span);
    } catch (error) {
      assert.notEqual(offset, 0, 'representable near-origin source must succeed');
      assert.match(String(error), /precision|represent|coordinate|geometry/i);
      continue;
    }
    const layout = dimensionLayout(dimension);
    assert.equal(layout.kind, 'span');
    const [, first, last] = layout.sourceNodes!;
    const actual = Math.hypot(last.x - first.x, last.y - first.y);
    assert.ok(Math.abs(actual / expectedChord - 1) < 1e-6, `source chord ${actual}, expected ${expectedChord}`);
  }
});


test('trusted current arc-length variant cannot bypass strict version 14', () => {
  const h = new History();
  h.execute({ type: 'add', entity: { ...arcLengthDimensionFromSource(source, p(20, 20), 1), id: 'dimension', layerId: '0' } });
  assert.throws(() => validateDocument({ ...h.document, version: 14, entities: [h.document.entities[0]] }));
});
