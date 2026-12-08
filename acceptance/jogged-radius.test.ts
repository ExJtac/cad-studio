import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument, validateDocument } from '../src/cad.ts';
import { dimensionLayout, joggedRadiusDimensionFromSource } from '../src/dimensions.ts';

const p = (x: number, y: number) => ({ x, y });
const source = { kind: 'circle' as const, center: p(0, 0), radius: 10 };
const create = (angle = 45) => joggedRadiusDimensionFromSource(source, p(0, -4), p(20, 0), p(5, -2), 1, angle);
const near = (a: number, b: number, tolerance = 1e-8) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);

test('jogged radius preserves true source and snapshot independently of override and placement', () => {
  const d = create();
  assert.deepEqual(d.source, source);
  const layout = dimensionLayout(d);
  assert.deepEqual(layout.jog.overrideCenter, p(0, -4));
  assert.deepEqual(layout.jog.placement, p(20, 0));
  assert.deepEqual(layout.jog.jogPick, p(5, -2));
  near(layout.measurement, 10);
  assert.equal(layout.label.text, 'R10');
  const h = new History();
  h.execute({ type: 'add', entity: { kind: 'circle', id: 'c', layerId: '0', center: p(0, 0), radius: 10 } });
  h.execute({ type: 'add', entity: { ...d, id: 'd', layerId: '0' } });
  h.execute({ type: 'delete', ids: ['c'] });
  assert.deepEqual((h.document.entities[0] as any).source, source);
  assert.deepEqual(parseDocument(serializeDocument(h.document)), h.document);
});

test('invalid jog parameters preserve prior document and redo', () => {
  const h = new History();
  h.execute({ type: 'add', entity: { ...create(), id: 'd', layerId: '0' } });
  h.execute({ type: 'delete', ids: ['d'] });
  h.undo();
  const before = h.document, revision = h.revision;
  for (const angle of [0, 4.9, 90.1, Infinity]) {
    const { id, layerId, ...geometry } = before.entities[0] as any;
    assert.throws(() => h.execute({ type: 'edit-geometry', id, geometry: { ...geometry, jogAngle: angle } }));
    assert.equal(h.document, before);
    assert.equal(h.revision, revision);
    assert.equal(h.canRedo, true);
  }
});

test('genuine v15 input migrates without losing its DWG report and v15 rejects new variant', () => {
  const old = JSON.parse(readFileSync('acceptance/fixtures/m27-produced-v15.cadstudio', 'utf8'));
  const next = parseDocument(JSON.stringify(old));
  assert.equal(next.version, 20);
  assert.deepEqual(JSON.parse(JSON.stringify(next.dwgImport)), old.dwgImport);
  assert.deepEqual(next.layers, old.layers);
  assert.equal(next.units, old.units);
  const h = new History();
  h.execute({ type: 'add', entity: { ...create(), id: 'd', layerId: '0' } });
  assert.throws(() => validateDocument({ ...h.document, version: 15 }));
  for (const change of [{ unexpected: 1 }, { jogAngle: null }, { jogSide: 0 }]) {
    const invalid = JSON.parse(serializeDocument(h.document));
    Object.assign(invalid.entities[0], change);
    assert.throws(() => parseDocument(JSON.stringify(invalid)));
  }
});

test('collinear short placement and past-rim override have no retraced horizontal supports', () => {
  for (const [override, placement, jog] of [
    [p(0, 0), p(2, 0), p(5, 0)],
    [p(14, 0), p(20, 0), p(12, 0)],
  ]) {
    const d = joggedRadiusDimensionFromSource(source, override, placement, jog, 1, 45);
    const layout = dimensionLayout(d);
    assert.equal(layout.kind, 'span');
    assert.equal(layout.dimensionLine.kind, 'path');
    if (layout.dimensionLine.kind !== 'path') throw new Error('Expected a leader path');
    const paths = [layout.dimensionLine.points, ...layout.dimensionLine.branches];
    const intervals: [number, number][] = [];
    for (const path of paths) for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      if (Math.abs(a.y) < 1e-10 && Math.abs(b.y) < 1e-10 && a.x !== b.x) {
        intervals.push([Math.min(a.x, b.x), Math.max(a.x, b.x)]);
      }
    }
    for (let i = 0; i < intervals.length; i++) for (let j = i + 1; j < intervals.length; j++) {
      assert.ok(Math.min(intervals[i][1], intervals[j][1]) <= Math.max(intervals[i][0], intervals[j][0]) + 1e-10,
        `overlapping support segments: ${JSON.stringify(intervals)}`);
    }
    near(layout.measurement, 10);
  }
});

test('rotating an authored collinear jog preserves its geometry and source radius', () => {
  for (const angle of [17, 33, 123]) {
    const h = new History();
    const original = joggedRadiusDimensionFromSource(source, p(2, 0), p(20, 0), p(6, 0), 1, 45);
    h.execute({ type: 'add', entity: { ...original, id: 'd', layerId: '0' } });
    h.execute({ type: 'rotate', ids: ['d'], base: p(0, 0), angle });
    const rotated = h.document.entities[0];
    assert.ok(rotated.kind === 'dimension' && rotated.mode === 'jogged-radius');
    near(dimensionLayout(rotated).measurement, 10);
    h.undo();
    assert.deepEqual(h.document.entities[0], { ...original, id: 'd', layerId: '0' });
  }
});

test('off-axis 45 and 90 degree jog bridges preserve station and parallel tracks', () => {
  for (const angle of [45, 90]) {
    const layout = dimensionLayout(create(angle));
    assert.equal(layout.kind, 'span');
    assert.equal(layout.dimensionLine.kind, 'path');
    if (layout.dimensionLine.kind !== 'path') throw new Error('Expected a leader path');
    const points = layout.dimensionLine.points;
    const bridgeStart = points[1], bridgeEnd = points[2];
    near(bridgeStart.y, -4);
    near(bridgeEnd.y, 0);
    near((bridgeStart.x + bridgeEnd.x) / 2, 5);
    near(bridgeEnd.x - bridgeStart.x, angle === 45 ? 4 : 0);
    near(layout.jog.midpoint.x, 5);
    near(layout.jog.midpoint.y, -2);
    near(layout.jog.rim.x, 10);
    near(layout.jog.rim.y, 0);
    for (let i = 1; i < points.length; i++) assert.notDeepEqual(points[i], points[i - 1]);
  }
});

test('genuine tiny off-axis override remains distinct after oblique rotation', () => {
  const h = new History();
  const offset = joggedRadiusDimensionFromSource(source, p(2, 1e-12), p(20, 0), p(6, 0), 1, 90);
  h.execute({ type: 'add', entity: { ...offset, id: 'd', layerId: '0' } });
  const before = h.document.entities[0];
  assert.ok(before.kind === 'dimension' && before.mode === 'jogged-radius');
  assert.notEqual(before.localOverride.y, 0);
  const local = before.localOverride.y;
  try {
    h.execute({ type: 'rotate', ids: ['d'], base: p(0, 0), angle: 33 });
  } catch (error) {
    assert.match(String(error), /precision|represent/i);
    assert.equal(h.document.entities[0], before);
    return;
  }
  const after = h.document.entities[0];
  assert.ok(after.kind === 'dimension' && after.mode === 'jogged-radius');
  assert.equal(after.localOverride.y, local);
  near(dimensionLayout(after).measurement, 10);
});

test('mirror preserves physical jog and radius with reversed handedness', () => {
  const h = new History();
  h.execute({ type: 'add', entity: { ...create(), id: 'd', layerId: '0' } });
  h.execute({ type: 'mirror', copies: [{ id: 'd', newId: 'm' }], axisStart: p(0, -1), axisEnd: p(0, 1) });
  const a = dimensionLayout(h.document.entities[0] as any);
  const b = dimensionLayout(h.document.entities[1] as any);
  assert.equal(a.kind, 'span'); assert.equal(b.kind, 'span');
  assert.equal(a.dimensionLine.kind, 'path'); assert.equal(b.dimensionLine.kind, 'path');
  if (a.dimensionLine.kind !== 'path' || b.dimensionLine.kind !== 'path') throw new Error('Expected paths');
  assert.equal(a.dimensionLine.points.length, b.dimensionLine.points.length);
  a.dimensionLine.points.forEach((point, i) => {
    near(b.dimensionLine.points[i].x, -point.x);
    near(b.dimensionLine.points[i].y, point.y);
  });
  near(b.measurement, 10);
});

test('reflected nested block and one-level Explode preserve physical jog path and scaled radius', async () => {
  const { projectedEntities } = await import('../src/blocks.ts');
  const h = new History();
  h.execute({ type: 'add', entity: { ...create(), id: 'd', layerId: '0' } });
  h.execute({ type: 'define-block', blockId: 'inner', name: 'Inner', basePoint: p(0, 0), sourceIds: ['d'] });
  h.execute({ type: 'add', entity: { kind: 'insert', id: 'nested', layerId: '0', blockId: 'inner', position: p(10, 20), rotation: 90, scale: 2, handedness: -1 } });
  h.execute({ type: 'define-block', blockId: 'outer', name: 'Outer', basePoint: p(0, 0), sourceIds: ['nested'] });
  h.execute({ type: 'add', entity: { kind: 'insert', id: 'top', layerId: '0', blockId: 'outer', position: p(100, 200), rotation: 0, scale: 1, handedness: 1 } });
  const leaf = projectedEntities(h.document).find(group => group.owner.id === 'top')!.members[0].entity;
  assert.ok(leaf.kind === 'dimension' && leaf.mode === 'jogged-radius');
  const layout = dimensionLayout(leaf);
  near(layout.measurement, 20);
  near(layout.jog.trueCenter.x, 110); near(layout.jog.trueCenter.y, 220);
  near(layout.jog.overrideCenter.x, 102); near(layout.jog.overrideCenter.y, 220);
  near(layout.jog.midpoint.x, 106); near(layout.jog.midpoint.y, 230);
  let id = 0;
  const result = h.explodeEntities(['top'], () => `piece-${++id}`);
  const exploded = projectedEntities(h.document).find(group => group.owner.id === result.pieceIds[0])!.members[0].entity;
  assert.ok(exploded.kind === 'dimension');
  assert.deepEqual(dimensionLayout(exploded), layout);
});

test('curved source extension and gap belong to the source snapshot', () => {
  const arc = { kind: 'arc' as const, center: p(0, 0), radius: 10, startAngle: 0, signedSweepAngle: 90 };
  const make = (gap: number) => joggedRadiusDimensionFromSource(arc, p(-4, 0), p(0, -20), p(-2, -5), 1, 90, { enabled: true, gap });
  const plain = dimensionLayout(make(0));
  const short = dimensionLayout(make(2));
  near(plain.measurement, 10);
  assert.equal(plain.arcExtensions.length, 1);
  assert.equal(short.arcExtensions.length, 1);
  near(plain.arcExtensions[0].sweepAngle - short.arcExtensions[0].sweepAngle, 2 / 10 * 180 / Math.PI);
  assert.equal(dimensionLayout(make(100)).arcExtensions.length, 0);
});

test('annotation-only bounds omit distant true source center', async () => {
  const { bounds } = await import('../src/cad.ts');
  const distant = { kind: 'circle' as const, center: p(-10000, 0), radius: 10010 };
  const h = new History();
  h.execute({ type: 'add', entity: { ...joggedRadiusDimensionFromSource(distant, p(0, -4), p(20, 0), p(5, -2), 1, 90), id: 'd', layerId: '0' } });
  const box = bounds(h.document.entities)!;
  assert.ok(box.minX > -100, `source center leaked into annotation bounds: ${box.minX}`);
  assert.ok(box.maxX >= 10);
});
