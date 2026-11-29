import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { angularDimensionFromSource, dimensionLayout } from '../src/dimensions.ts';
import { selectInRegion } from '../src/selection.ts';

const p = (x: number, y: number) => ({ x, y });
const near = (actual: number, expected: number, tolerance = 1e-8) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
};
const points = { kind: 'points' as const, vertex: p(0, 0), first: p(10, 0), second: p(0, 10) };
const make = (placement: { x: number; y: number }) => angularDimensionFromSource(points, placement, 2);

test('three-point placements choose independent minor, reflex and opposite-ray sectors', () => {
  for (const [placement, expected] of [[p(10, 10), 90], [p(-10, -10), 270]] as const) {
    const layout = dimensionLayout(make(placement));
    near(layout.measurement, expected);
    assert.equal(layout.measurementUnit, 'degrees');
    assert.equal(layout.label.text, `${expected}°`);
    assert.equal(layout.dimensionLine.kind, 'arc');
    if (layout.dimensionLine.kind === 'arc') {
      near(layout.dimensionLine.radius, Math.hypot(placement.x, placement.y));
      near(layout.dimensionLine.sweepAngle, expected);
    }
  }
  const opposite = { ...points, second: p(-10, 0) };
  for (const placement of [p(0, 10), p(0, -10)]) {
    near(dimensionLayout(angularDimensionFromSource(opposite, placement, 2)).measurement, 180);
  }
});

test('ARC and signed minor/major bulge sectors preserve independent snapshot facts', () => {
  const arc = { kind: 'arc' as const, center: p(0, 0), radius: 10, startAngle: 0, signedSweepAngle: 90 };
  near(dimensionLayout(angularDimensionFromSource(arc, p(10, 10), 2)).measurement, 90);
  for (const [bulge, placement, expected] of [
    [.5, p(5, -10), 106.26020470831197],
    [-.5, p(5, 10), 106.26020470831197],
    [2, p(5, -15), 253.73979529168807],
    [-2, p(5, 15), 253.73979529168807],
  ] as const) {
    const source = { kind: 'polyline-arc' as const, start: p(0, 0), end: p(10, 0), bulge };
    const dimension = angularDimensionFromSource(source, placement, 1);
    assert.deepEqual(dimension.source, source);
    near(dimensionLayout(dimension).measurement, expected);
  }
});

test('invalid boundary inputs refuse atomically with redo intact', () => {
  const h = new History();
  h.execute({ type: 'rename', name: 'changed' }); h.undo();
  const before = h.document, revision = h.revision;
  for (const [source, placement] of [
    [{ ...points, first: p(0, 0) }, p(10, 10)],
    [{ ...points, second: p(20, 0) }, p(10, 10)],
    [points, p(0, 0)],
    [points, p(10, 0)],
    [points, p(0, 10)],
  ] as const) {
    assert.throws(() => h.execute({ type: 'add', entity: { ...angularDimensionFromSource(source, placement, 2), id: 'bad', layerId: '0' } }));
    assert.equal(h.document, before); assert.equal(h.revision, revision); assert.equal(h.canRedo, true);
  }
});

test('angular dimension arc is selected where its chord is absent', () => {
  const h = new History();
  h.execute({ type: 'add', entity: { ...make(p(10, 10)), id: 'angle', layerId: '0' } });
  // At 45 degrees the analytic arc passes through (10,10), while its chord is x+y=sqrt(200).
  assert.deepEqual(selectInRegion(h.document, p(9.95, 9.95), p(10.05, 10.05), 'crossing'), ['angle']);
  assert.deepEqual(selectInRegion(h.document, p(7, 7), p(7.05, 7.05), 'crossing'), []);
});

test('genuine v11 fixture and immutable DWG report migrate without source loss', () => {
  const old = JSON.parse(readFileSync('acceptance/fixtures/m23-produced-v11.cadstudio', 'utf8'));
  const drawing = parseDocument(JSON.stringify(old));
  assert.equal(drawing.version, 17);
  assert.deepEqual(JSON.parse(JSON.stringify(drawing.dwgImport)), old.dwgImport);
  assert.deepEqual(drawing.layers, old.layers);
  assert.deepEqual(drawing.entities, old.entities);
  assert.deepEqual(parseDocument(serializeDocument(drawing)), drawing);
});

test('source arc remains a snapshot after original edit and deletion', () => {
  const h = new History();
  const source = { kind: 'arc' as const, center: p(0, 0), radius: 10, startAngle: 0, signedSweepAngle: 90 };
  h.execute({ type: 'add', entity: { kind: 'arc', id: 'source', layerId: '0', center: p(0, 0), radius: 10, startAngle: 0, sweepAngle: 90 } });
  h.execute({ type: 'add', entity: { ...angularDimensionFromSource(source, p(10, 10), 2), id: 'angular', layerId: '0' } });
  const before = h.document.entities.find(entity => entity.id === 'angular');
  h.execute({ type: 'edit-geometry', id: 'source', geometry: { kind: 'arc', center: p(2, 3), radius: 6, startAngle: 10, sweepAngle: 50 } });
  assert.deepEqual(h.document.entities.find(entity => entity.id === 'angular'), before);
  h.execute({ type: 'delete', ids: ['source'] });
  assert.deepEqual(h.document.entities.find(entity => entity.id === 'angular'), before);
  h.undo(); h.undo();
  assert.deepEqual(h.document.entities.find(entity => entity.id === 'angular'), before);
});

test('scale and mirror keep angular measurement and select reflected physical sector', () => {
  const h = new History();
  h.execute({ type: 'add', entity: { ...make(p(10, 10)), id: 'angular', layerId: '0' } });
  h.execute({ type: 'mirror', copies: [{ id: 'angular', newId: 'mirror' }], axisStart: p(0, -1), axisEnd: p(0, 1) });
  let mirrored = h.document.entities.find(entity => entity.id === 'mirror');
  assert.ok(mirrored?.kind === 'dimension');
  let layout = dimensionLayout(mirrored);
  near(layout.measurement, 90); assert.equal(layout.label.text, '90°');
  assert.equal(layout.dimensionLine.kind, 'arc');
  if (layout.dimensionLine.kind === 'arc') {
    near(layout.dimensionLine.center.x, 0); near(layout.dimensionLine.center.y, 0);
    near(layout.dimensionLine.startAngle, 90); near(layout.dimensionLine.sweepAngle, 90);
  }
  h.execute({ type: 'scale', ids: ['mirror'], base: p(0, 0), factor: 2 });
  mirrored = h.document.entities.find(entity => entity.id === 'mirror');
  assert.ok(mirrored?.kind === 'dimension'); layout = dimensionLayout(mirrored);
  near(layout.measurement, 90); assert.equal(layout.dimensionLine.kind, 'arc');
  if (layout.dimensionLine.kind === 'arc') near(layout.dimensionLine.radius, 2 * Math.sqrt(200));
  near(mirrored.textHeight, 4);
});

test('near-boundary genuine sector remains measurable instead of rounded to a boundary', () => {
  const theta = .001 * Math.PI / 180;
  const placement = p(20 * Math.cos(theta), 20 * Math.sin(theta));
  const dimension = angularDimensionFromSource(points, placement, .1);
  near(dimensionLayout(dimension).measurement, 90);
  assert.equal(dimensionLayout(dimension).dimensionLine.kind, 'arc');
});

test('small genuine angular sliver is retained or explicitly rejected at translated precision', () => {
  const separation = .001 * Math.PI / 180;
  const middle = separation / 2;
  const source = { kind: 'points' as const, vertex: p(0, 0), first: p(10, 0), second: p(10 * Math.cos(separation), 10 * Math.sin(separation)) };
  const placement = p(20 * Math.cos(middle), 20 * Math.sin(middle));
  const nearOrigin = angularDimensionFromSource(source, placement, .00001);
  near(dimensionLayout(nearOrigin).measurement, .001, 1e-9);
  const shift = p(1e9, -1e9), offset = (point: { x: number; y: number }) => p(point.x + shift.x, point.y + shift.y);
  let translated;
  try {
    translated = angularDimensionFromSource({ ...source, vertex: offset(source.vertex), first: offset(source.first), second: offset(source.second) }, offset(placement), .00001);
  } catch (error) {
    assert.match(String(error), /precision|represent|coordinate|geometry/i);
    return;
  }
  near(dimensionLayout(translated).measurement, .001, 1e-5);
});

test('translated source endpoint ray is unresolved and nearby distinct sides choose the right sector', () => {
  const center = p(1000, -2000);
  const source = { kind: 'arc' as const, center, radius: 10, startAngle: 0, signedSweepAngle: 17 };
  const placement = (degrees: number) => p(center.x + 20 * Math.cos(degrees * Math.PI / 180), center.y + 20 * Math.sin(degrees * Math.PI / 180));
  assert.throws(() => angularDimensionFromSource(source, placement(17), 1), /boundary|ambig|precision/i);
  near(dimensionLayout(angularDimensionFromSource(source, placement(16.9999), 1)).measurement, 17);
  near(dimensionLayout(angularDimensionFromSource(source, placement(17.0001), 1)).measurement, 343);
});

test('nested reflected angular sector preserves physical arc and one-level explode', async () => {
  const { projectedEntities } = await import('../src/blocks.ts');
  const h = new History();
  h.execute({ type: 'add', entity: { ...make(p(10, 10)), id: 'angular', layerId: '0' } });
  h.execute({ type: 'define-block', blockId: 'inner', name: 'Inner', basePoint: p(0, 0), sourceIds: ['angular'] });
  h.execute({ type: 'add', entity: { kind: 'insert', id: 'nested', layerId: '0', blockId: 'inner', position: p(10, 20), rotation: 90, scale: 2, handedness: -1 } });
  h.execute({ type: 'define-block', blockId: 'outer', name: 'Outer', basePoint: p(0, 0), sourceIds: ['nested'] });
  h.execute({ type: 'add', entity: { kind: 'insert', id: 'top', layerId: '0', blockId: 'outer', position: p(100, 200), rotation: 0, scale: 1, handedness: 1 } });
  const before = projectedEntities(h.document).find(group => group.owner.id === 'top')!.members[0].entity;
  assert.ok(before.kind === 'dimension');
  const layout = dimensionLayout(before);
  near(layout.measurement, 90); assert.equal(layout.dimensionLine.kind, 'arc');
  if (layout.dimensionLine.kind === 'arc') {
    near(layout.dimensionLine.center.x, 110); near(layout.dimensionLine.center.y, 220);
    near(layout.dimensionLine.radius, 2 * Math.sqrt(200));
    near(layout.dimensionLine.startAngle, 0); near(layout.dimensionLine.sweepAngle, 90);
  }
  let id = 0;
  const result = h.explodeEntities(['top'], () => `piece-${++id}`);
  assert.equal(result.pieceIds.length, 1);
  const after = projectedEntities(h.document).find(group => group.owner.id === result.pieceIds[0])!.members[0].entity;
  assert.ok(after.kind === 'dimension'); assert.deepEqual(dimensionLayout(after), layout);
});

test('translated small ARC snapshot preserves authoritative source angle or explicitly refuses', () => {
  const angle = .00005 * Math.PI / 180;
  for (const offset of [0, 1e6]) {
    const source = { kind: 'arc' as const, center: p(offset, offset), radius: 1, startAngle: 0, signedSweepAngle: .0001 };
    const placement = p(offset + 1e6 * Math.cos(angle), offset + 1e6 * Math.sin(angle));
    let dimension: ReturnType<typeof angularDimensionFromSource>;
    try {
      dimension = angularDimensionFromSource(source, placement, 100);
    } catch (error) {
      assert.match(String(error), /precision|represent|coordinate|geometry/i);
      continue;
    }
    const layout = dimensionLayout(dimension);
    near(layout.measurement, .0001, 1e-12);
    assert.equal(layout.dimensionLine.kind, 'arc');
    if (layout.dimensionLine.kind === 'arc') near(layout.dimensionLine.sweepAngle, .0001, 1e-12);
    assert.deepEqual(dimension.source, source);
  }
});

test('translated shallow bulge angular snapshot preserves independent sweep or refuses', () => {
  const bulge = 1e-5;
  const expected = 4 * Math.atan(bulge) * 180 / Math.PI;
  const radius = 10 * (1 + bulge * bulge) / (4 * bulge);
  const centerY = 10 * (1 - bulge * bulge) / (4 * bulge);
  for (const offset of [0, 1e6]) {
    const source = { kind: 'polyline-arc' as const, start: p(offset, offset), end: p(offset + 10, offset), bulge };
    const placement = p(offset + 5, offset + centerY - 2 * radius);
    let dimension: ReturnType<typeof angularDimensionFromSource>;
    try {
      dimension = angularDimensionFromSource(source, placement, 10);
    } catch (error) {
      assert.match(String(error), /precision|represent|coordinate|geometry/i);
      continue;
    }
    const layout = dimensionLayout(dimension);
    near(layout.measurement, expected, 1e-10);
    assert.equal(layout.dimensionLine.kind, 'arc');
    if (layout.dimensionLine.kind === 'arc') near(layout.dimensionLine.sweepAngle, expected, 1e-10);
    assert.deepEqual(dimension.source, source);
  }
});

test('included overflowing arc cardinal is refused while a comparable finite arc is accepted', () => {
  const build = (x: number) => ({
    source: { kind: 'points' as const, vertex: p(x, 0), first: p(x, 1e307), second: p(x - Math.SQRT1_2 * 1e307, Math.SQRT1_2 * 1e307) },
    placement: p(x - Math.SQRT1_2 * 5e307, -Math.SQRT1_2 * 5e307),
  });
  const finite = build(1e308);
  const valid = dimensionLayout(angularDimensionFromSource(finite.source, finite.placement, 1e306));
  near(valid.measurement, 315, 1e-8);
  const bad = build(1.38e308);
  const h = new History(); h.execute({ type: 'rename', name: 'changed' }); h.undo();
  const before = h.document, revision = h.revision;
  assert.throws(() => h.execute({ type: 'add', entity: { ...angularDimensionFromSource(bad.source, bad.placement, 1e306), id: 'bad', layerId: '0' } }), /range|finite|precision|represent|coordinate|geometry/i);
  assert.equal(h.document, before); assert.equal(h.revision, revision); assert.equal(h.canRedo, true);
});
