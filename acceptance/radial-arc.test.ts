import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument, validateDocument } from '../src/cad.ts';
import { dimensionLayout, radialDimensionFromSource } from '../src/dimensions.ts';

const p = (x: number, y: number) => ({ x, y });
const near = (actual: number, expected: number, tolerance = 1e-8) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
};
const sourceArc = { kind: 'arc' as const, center: p(0, 0), radius: 10, startAngle: 0, signedSweepAngle: 90 };
const make = (mode: 'radius' | 'diameter', source: any, placement = p(20, 0), extension?: any) =>
  radialDimensionFromSource(mode, source, placement, 2, extension);

test('signed minor and major bulge snapshots retain source facts and independent radius', () => {
  for (const bulge of [0.5, -0.5, 2, -2]) {
    const source = { kind: 'polyline-arc' as const, start: p(0, 0), end: p(10, 0), bulge };
    for (const mode of ['radius', 'diameter'] as const) {
      const d = make(mode, source);
      assert.deepEqual(d.source, source);
      near(dimensionLayout(d).measurement, mode === 'radius' ? 6.25 : 12.5);
      assert.equal(dimensionLayout(d).label.text, mode === 'radius' ? 'R6.25' : '⌀12.5');
    }
  }
});

test('arc extension chooses nearest endpoint and ties use source traversal-first', () => {
  const on = dimensionLayout(make('radius', sourceArc, p(20, 20)));
  assert.equal(on.arcExtensions.length, 0);
  const off = dimensionLayout(make('radius', sourceArc, p(0, -20)));
  assert.equal(off.arcExtensions.length, 1);
  const end = off.arcExtensions[0];
  near(end.startAngle, 270);
  near(end.sweepAngle, 90);
  const tied = dimensionLayout(make('radius', sourceArc, p(-1, -1)));
  assert.equal(tied.arcExtensions.length, 1);
  const touches = (arc: any, x: number, y: number) => [arc.start, arc.end].some(q => Math.hypot(q.x - x, q.y - y) < 1e-8);
  assert.ok(touches(tied.arcExtensions[0], 10, 0), 'tie uses traversal-first source endpoint');
  const reverse = { ...sourceArc, startAngle: 90, signedSweepAngle: -90 };
  const reversed = dimensionLayout(make('radius', reverse, p(-1, -1)));
  assert.equal(reversed.arcExtensions.length, 1);
  assert.ok(touches(reversed.arcExtensions[0], 0, 10), 'reversed traversal selects physical first endpoint');
});

test('extension enabled and gap affect only annotation, never source or measurement', () => {
  const zero = make('radius', sourceArc, p(0, -20));
  const gap = make('radius', sourceArc, p(0, -20), { enabled: true, gap: 2 });
  const hidden = make('radius', sourceArc, p(0, -20), { enabled: true, gap: 100 });
  const disabled = make('radius', sourceArc, p(0, -20), { enabled: false, gap: 0 });
  assert.equal(dimensionLayout(zero).arcExtensions.length, 1);
  assert.equal(dimensionLayout(gap).arcExtensions.length, 1);
  assert.equal(dimensionLayout(hidden).arcExtensions.length, 0);
  assert.equal(dimensionLayout(disabled).arcExtensions.length, 0);
  assert.ok(dimensionLayout(gap).arcExtensions[0].sweepAngle < dimensionLayout(zero).arcExtensions[0].sweepAngle);
  near(dimensionLayout(gap).arcExtensions[0].sweepAngle, 90 - (2 / 10) * 180 / Math.PI);
  for (const d of [gap, hidden, disabled]) {
    assert.deepEqual(d.source, zero.source);
    near(dimensionLayout(d).measurement, 10);
  }
  assert.throws(() => make('radius', sourceArc, p(0, -20), { enabled: true, gap: -1 }));
});

test('genuine v10 producer migrates while preserving immutable DWG report and entity facts', () => {
  const old = JSON.parse(readFileSync('acceptance/fixtures/m22-produced-v10.cadstudio', 'utf8'));
  const next = parseDocument(JSON.stringify(old));
  assert.equal(next.version, 15);
  assert.deepEqual(JSON.parse(JSON.stringify(next.dwgImport)), old.dwgImport);
  assert.deepEqual(next.layers, old.layers);
  assert.equal(next.units, old.units);
  assert.equal(next.entities.length, old.entities.length);
  for (const previous of old.entities) {
    const migrated = next.entities.find(e => e.id === previous.id);
    assert.ok(migrated);
    if (previous.kind === 'dimension' && (previous.mode === 'radius' || previous.mode === 'diameter')) {
      assert.equal(migrated.kind, 'dimension');
      assert.deepEqual((migrated as any).source, { kind: 'circle', center: previous.center, radius: previous.radius });
      assert.deepEqual((migrated as any).extension, { enabled: true, gap: 0 });
    } else {
      assert.deepEqual(migrated, previous);
    }
  }
  assert.deepEqual(parseDocument(serializeDocument(next)), next);
});

test('source snapshots are independent of later arc edits and rejected geometry preserves redo', () => {
  const h = new History();
  h.execute({ type: 'add', entity: { kind: 'arc', id: 'source', layerId: '0', center: p(0, 0), radius: 10, startAngle: 0, sweepAngle: 90 } });
  h.execute({ type: 'add', entity: { ...make('radius', sourceArc), id: 'dimension', layerId: '0' } });
  const snapshot = h.document.entities.find(e => e.id === 'dimension');
  h.execute({ type: 'delete', ids: ['source'] });
  assert.deepEqual(h.document.entities.find(e => e.id === 'dimension'), snapshot);
  h.undo();
  const before = h.document, revision = h.revision;
  assert.throws(() => h.execute({ type: 'add', entity: { ...make('radius', sourceArc), id: 'bad', layerId: '0', extension: { enabled: true, gap: -1 } } }));
  assert.equal(h.document, before);
  assert.equal(h.revision, revision);
  assert.equal(h.canRedo, true);
});

test('shallow bulge either preserves source curvature or refuses without fabricating a center', () => {
  const source = { kind: 'polyline-arc' as const, start: p(0, 0), end: p(10, 0), bulge: 1e-8 };
  let dimension: ReturnType<typeof make>;
  try {
    dimension = make('radius', source, p(5, -1));
  } catch (error) {
    assert.match(String(error), /precision|represent|geometry|nearer/i);
    return;
  }
  assert.deepEqual(dimension.source, source);
  near(dimensionLayout(dimension).measurement, 250000000, 1e-6);
  const tip = dimensionLayout(dimension).arrows[0][0];
  near(tip.x, 5, 1e-9);
  near(tip.y, -5e-8, 1e-10);
});

test('tiny generated extension and gap retain their own scale', () => {
  const source = { ...sourceArc, signedSweepAngle: 0.00001 };
  const radians = 0.00002 * Math.PI / 180;
  const placement = p(20 * Math.cos(radians), 20 * Math.sin(radians));
  const plain = dimensionLayout(radialDimensionFromSource('radius', source, placement, 0.001));
  assert.equal(plain.arcExtensions.length, 1);
  near(plain.arcExtensions[0].sweepAngle, 0.00001, 1e-9);
  const gap = 10 * (0.00001 * Math.PI / 180) / 2;
  const shortened = dimensionLayout(radialDimensionFromSource('radius', source, placement, 0.001, { enabled: true, gap }));
  assert.equal(shortened.arcExtensions.length, 1);
  near(shortened.arcExtensions[0].sweepAngle, 0.000005, 1e-9);
});

test('authored endpoint placement is on-span without fabricating tiny extension', () => {
  const angle = 17 * Math.PI / 180;
  for (const origin of [p(0, 0), p(1000, -2000)]) {
    for (const distance of [10, 20]) {
      const source = { kind: 'arc' as const, center: origin, radius: 10, startAngle: 0, signedSweepAngle: 17 };
      const placement = p(origin.x + distance * Math.cos(angle), origin.y + distance * Math.sin(angle));
      const layout = dimensionLayout(radialDimensionFromSource('radius', source, placement, 1));
      near(layout.measurement, 10);
      assert.equal(layout.arcExtensions.length, 0);
    }
  }
  const outsideAngle = 17.0001 * Math.PI / 180;
  const outside = dimensionLayout(radialDimensionFromSource('radius', {
    kind: 'arc', center: p(0, 0), radius: 10, startAngle: 0, signedSweepAngle: 17,
  }, p(20 * Math.cos(outsideAngle), 20 * Math.sin(outsideAngle)), 0.1));
  assert.equal(outside.arcExtensions.length, 1);
  near(outside.arcExtensions[0].sweepAngle, 0.0001, 1e-8);
});

test('mirrored arc snapshot preserves traversal-first physical tie choice and scales gap', () => {
  const h = new History();
  const original = make('radius', sourceArc, p(-1, -1), { enabled: true, gap: 1 });
  h.execute({ type: 'add', entity: { ...original, id: 'radial', layerId: '0' } });
  h.execute({ type: 'mirror', copies: [{ id: 'radial', newId: 'mirrored' }], axisStart: p(0, -1), axisEnd: p(0, 1) });
  const reflected = h.document.entities.find(e => e.id === 'mirrored');
  assert.ok(reflected?.kind === 'dimension' && (reflected.mode === 'radius' || reflected.mode === 'diameter'));
  assert.ok(reflected.source.kind === 'arc');
  near(reflected.source.startAngle, 180);
  near(reflected.source.signedSweepAngle, -90);
  const arcs = dimensionLayout(reflected).arcExtensions;
  assert.equal(arcs.length, 1);
  const arc = arcs[0];
  assert.ok([arc.start, arc.end].some(q => Math.hypot(q.x + 10 * Math.cos(0.1), q.y + 10 * Math.sin(0.1)) < 1e-7));
  h.execute({ type: 'scale', ids: ['mirrored'], base: p(0, 0), factor: 2 });
  const scaled = h.document.entities.find(e => e.id === 'mirrored');
  assert.ok(scaled?.kind === 'dimension' && (scaled.mode === 'radius' || scaled.mode === 'diameter'));
  near(scaled.extension.gap, 2);
  near(dimensionLayout(scaled).measurement, 20);
});

test('version-specific source fields and disabled invalid extension gaps reject', () => {
  const h = new History();
  h.execute({ type: 'add', entity: { ...make('radius', sourceArc), id: 'd', layerId: '0' } });
  const trusted = h.document.entities[0];
  assert.throws(() => validateDocument({ ...h.document, version: 10, entities: [trusted] }));
  const v11 = JSON.parse(serializeDocument(h.document));
  v11.entities[0].center = p(0, 0);
  assert.throws(() => parseDocument(JSON.stringify(v11)));
  for (const gap of [-1, Infinity, NaN]) {
    assert.throws(() => make('radius', sourceArc, p(0, -20), { enabled: false, gap }));
  }
});

test('exact arc-length gap consumption hides continuation without hiding real remainder', () => {
  const source = { ...sourceArc, signedSweepAngle: 180 };
  const direction = 288 * Math.PI / 180;
  const placement = p(20 * Math.cos(direction), 20 * Math.sin(direction));
  const exactGap = 10 * 72 * Math.PI / 180;
  const consumed = dimensionLayout(radialDimensionFromSource('radius', source, placement, 1, { enabled: true, gap: exactGap }));
  assert.equal(consumed.arcExtensions.length, 0);
  const remaining = dimensionLayout(radialDimensionFromSource('radius', source, placement, 1, { enabled: true, gap: exactGap - 0.0001 }));
  assert.equal(remaining.arcExtensions.length, 1);
  near(remaining.arcExtensions[0].sweepAngle, 0.0001 / 10 * 180 / Math.PI, 1e-8);
});

test('finite polyline picker resolves curved seam and rejects ties, crossings and straight winners', async () => {
  const { pickProjectedSegment } = await import('../src/curve-projection.ts');
  const { polylineSegments } = await import('../src/polyline.ts');
  const pick = (shape: any, point: { x: number; y: number }) => pickProjectedSegment(polylineSegments(shape), point);
  const lens = {
    kind: 'polyline' as const,
    closed: true,
    vertices: [
      { point: p(0, 0), bulge: .5 },
      { point: p(10, 0), bulge: .5 },
    ],
  };
  assert.equal(pick(lens, p(5, -2.5)), 0);
  assert.equal(pick(lens, p(5, 2.5)), 1);
  assert.throws(() => pick(lens, p(0, 0)), /ambiguous/i);
  const mixed = {
    kind: 'polyline' as const,
    closed: false,
    vertices: [
      { point: p(0, 0), bulge: .5 },
      { point: p(10, 0), bulge: 0 },
      { point: p(20, 0), bulge: 0 },
    ],
  };
  assert.equal(pick(mixed, p(15, 0)), 1, 'nearest straight edge wins before arc admission');
  const crossing = {
    kind: 'polyline' as const,
    closed: false,
    vertices: [
      { point: p(0, 0), bulge: 1 },
      { point: p(10, 0), bulge: 0 },
      { point: p(0, 0), bulge: 1 },
      { point: p(10, 0), bulge: 0 },
    ],
  };
  assert.throws(() => pick(crossing, p(5, -5)), /ambiguous/i);
});

test('authored major bulge endpoint stays on-span and a real nearby off-span turn remains visible', () => {
  const start = p(1000, -2000);
  const end = p(1009.993908270191, -1999.651005032975);
  const source = { kind: 'polyline-arc' as const, start, end, bulge: 2 };
  const dx = end.x - start.x, dy = end.y - start.y;
  const center = p((start.x + end.x) / 2 + 3 * dy / 8, (start.y + end.y) / 2 - 3 * dx / 8);
  const vx = end.x - center.x, vy = end.y - center.y;
  for (const factor of [1, 2]) {
    const placement = p(center.x + factor * vx, center.y + factor * vy);
    const layout = dimensionLayout(radialDimensionFromSource('radius', source, placement, 1));
    assert.equal(layout.arcExtensions.length, 0);
  }
  const theta = 0.001 * Math.PI / 180;
  const outside = p(center.x + 2 * (vx * Math.cos(theta) - vy * Math.sin(theta)),
    center.y + 2 * (vx * Math.sin(theta) + vy * Math.cos(theta)));
  const layout = dimensionLayout(radialDimensionFromSource('radius', source, outside, 1));
  assert.equal(layout.arcExtensions.length, 1);
  near(layout.arcExtensions[0].sweepAngle, 0.001, 1e-8);
});
