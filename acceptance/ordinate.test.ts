import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument, validateDocument } from '../src/cad.ts';
import { dimensionLayout, ordinateDimensionFromPoints } from '../src/dimensions.ts';

const p = (x: number, y: number) => ({ x, y });
const datum = { origin: p(0, 0), rotation: 0, handedness: 1 as const };
const near = (actual: number, expected: number, tolerance = 1e-8) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
};

test('rotated datum preserves signed local facts and absolute X/Y measurements including zero', () => {
  const rotated = { origin: p(10, 20), rotation: 90, handedness: 1 as const };
  for (const [axis, expected] of [['x', 4], ['y', 3]] as const) {
    const layout = dimensionLayout(ordinateDimensionFromPoints(axis, rotated, p(7, 24), p(12, 29), 1));
    assert.equal(layout.kind, 'ordinate');
    if (layout.kind === 'ordinate') {
      near(layout.localFeature.x, 4); near(layout.localFeature.y, 3);
      near(layout.measurement, expected); assert.equal(layout.label.text, String(expected));
    }
  }
  const zero = dimensionLayout(ordinateDimensionFromPoints('x', datum, p(0, 4), p(5, 9), 1));
  assert.equal(zero.kind, 'ordinate');
  if (zero.kind === 'ordinate') { near(zero.measurement, 0); assert.equal(zero.label.text, '0'); }
  const negative = dimensionLayout(ordinateDimensionFromPoints('x', datum, p(-3, 4), p(2, 9), 1));
  assert.equal(negative.kind, 'ordinate');
  if (negative.kind === 'ordinate') { near(negative.localFeature.x, -3); near(negative.measurement, 3); }
});

test('explicit X horizontal leader and three-segment policy accept zero perpendicular delta', () => {
  const d = ordinateDimensionFromPoints('x', datum, p(5, 5), p(10, 5), 1);
  const layout = dimensionLayout(d);
  assert.equal(layout.kind, 'ordinate');
  if (layout.kind === 'ordinate') {
    assert.deepEqual(layout.leader, [p(5, 5), p(5, 6), p(10, 4), p(10, 5)]);
    near(layout.measurement, 5);
  }
  const straight = dimensionLayout(ordinateDimensionFromPoints('x', datum, p(5, 5), p(5, 10), 1));
  assert.equal(straight.kind, 'ordinate');
  if (straight.kind === 'ordinate') assert.deepEqual(straight.leader, [p(5, 5), p(5, 10)]);
});

test('Auto resolves once including exact tie to Y', () => {
  for (const [placement, expected] of [[p(1, 3), 'x'], [p(3, 1), 'y'], [p(3, 3), 'y']] as const) {
    const dimension = ordinateDimensionFromPoints('auto', datum, p(0, 0), placement, 1);
    assert.equal(dimension.axis, expected);
    const h = new History();
    h.execute({ type: 'add', entity: { ...dimension, id: 'd', layerId: '0' } });
    const before = h.document.entities[0];
    assert.ok(before.kind === 'dimension' && before.mode === 'ordinate');
    h.execute({ type: 'edit-geometry', id: 'd', geometry: { ...before, localLeader: p(-5, 1) } });
    const after = h.document.entities[0];
    assert.ok(after.kind === 'dimension' && after.mode === 'ordinate');
    assert.equal(after.axis, expected);
  }
});

test('coincident feature and placement refuse atomically while preserving redo', () => {
  const h = new History(); h.execute({ type: 'rename', name: 'changed' }); h.undo();
  const before = h.document, revision = h.revision;
  assert.throws(() => h.execute({ type: 'add', entity: { ...ordinateDimensionFromPoints('x', datum, p(5, 5), p(5, 5), 1), id: 'bad', layerId: '0' } }));
  assert.equal(h.document, before); assert.equal(h.revision, revision); assert.equal(h.canRedo, true);
});

test('genuine v13 drawing migrates without loss of prior DWG report', () => {
  const old = JSON.parse(readFileSync('acceptance/fixtures/m25-produced-v13.cadstudio', 'utf8'));
  const drawing = parseDocument(JSON.stringify(old));
  assert.equal(drawing.version, 17);
  assert.deepEqual(JSON.parse(JSON.stringify(drawing.dwgImport)), old.dwgImport);
  assert.deepEqual(drawing.entities, old.entities);
  assert.deepEqual(drawing.layers, old.layers);
  assert.equal(drawing.units, old.units);
  assert.deepEqual(parseDocument(serializeDocument(drawing)), drawing);
});

test('mirrored and nested datum frame preserves signed local coordinates and zero after Explode', async () => {
  const { projectedEntities } = await import('../src/blocks.ts');
  for (const feature of [p(7, 24), p(7, 20)]) {
    const rotated = { origin: p(10, 20), rotation: 90, handedness: 1 as const };
    const h = new History();
    h.execute({ type: 'add', entity: { ...ordinateDimensionFromPoints('x', rotated, feature, p(12, 29), 1), id: 'd', layerId: '0' } });
    const initial = dimensionLayout(h.document.entities[0] as any);
    assert.equal(initial.kind, 'ordinate');
    h.execute({ type: 'mirror', copies: [{ id: 'd', newId: 'reflected' }], axisStart: p(0, -1), axisEnd: p(0, 1) });
    const reflected = h.document.entities.find(entity => entity.id === 'reflected');
    assert.ok(reflected?.kind === 'dimension' && reflected.mode === 'ordinate');
    assert.equal(reflected.datum.handedness, -1);
    const mirrored = dimensionLayout(reflected);
    assert.equal(mirrored.kind, 'ordinate');
    if (initial.kind === 'ordinate' && mirrored.kind === 'ordinate') {
      near(mirrored.localFeature.x, initial.localFeature.x); near(mirrored.localFeature.y, initial.localFeature.y);
      near(mirrored.measurement, initial.measurement);
      if (feature.y === 24) {
        assert.deepEqual(mirrored.leader, [p(-7, 24), p(-8, 24), p(-11, 29), p(-12, 29)]);
      }
    }
    h.execute({ type: 'define-block', blockId: 'inner', name: 'Inner', basePoint: p(0, 0), sourceIds: ['reflected'] });
    h.execute({ type: 'add', entity: { kind: 'insert', id: 'nested', layerId: '0', blockId: 'inner', position: p(10, 20), rotation: 0, scale: 2, handedness: 1 } });
    h.execute({ type: 'define-block', blockId: 'outer', name: 'Outer', basePoint: p(0, 0), sourceIds: ['nested'] });
    h.execute({ type: 'add', entity: { kind: 'insert', id: 'top', layerId: '0', blockId: 'outer', position: p(100, 200), rotation: 0, scale: 1, handedness: 1 } });
    const leaf = projectedEntities(h.document).find(group => group.owner.id === 'top')!.members[0].entity;
    assert.ok(leaf.kind === 'dimension'); const layout = dimensionLayout(leaf);
    if (initial.kind === 'ordinate' && layout.kind === 'ordinate') {
      near(layout.localFeature.x, initial.localFeature.x * 2); near(layout.localFeature.y, initial.localFeature.y * 2);
      near(layout.measurement, initial.measurement * 2);
      if (feature.y === 24) {
        assert.deepEqual(layout.leader, [p(96, 268), p(94, 268), p(88, 278), p(86, 278)]);
      }
    } else assert.fail('expected ordinate');
    let id = 0; const result = h.explodeEntities(['top'], () => `piece-${++id}`);
    const exploded = projectedEntities(h.document).find(group => group.owner.id === result.pieceIds[0])!.members[0].entity;
    assert.ok(exploded.kind === 'dimension'); assert.deepEqual(dimensionLayout(exploded), layout);
  }
});

test('rotation preserves authored exact zero without erasing genuine tiny ordinate', () => {
  for (const value of [0, 1e-8]) {
    const h = new History();
    h.execute({ type: 'add', entity: { ...ordinateDimensionFromPoints('x', datum, p(value, 4), p(5, 9), 1), id: 'd', layerId: '0' } });
    h.execute({ type: 'rotate', ids: ['d'], base: p(0, 0), angle: 17 });
    const dimension = h.document.entities[0];
    assert.ok(dimension.kind === 'dimension');
    const layout = dimensionLayout(dimension);
    assert.equal(layout.kind, 'ordinate');
    if (layout.kind === 'ordinate') {
      if (value === 0) assert.equal(layout.measurement, 0);
      else near(layout.measurement, value, 1e-12);
    }
  }
});

test('tiny authored nonzero local offsets are retained or explicitly refused, never silently zeroed', () => {
  const angle = 17 * Math.PI / 180;
  const rotated = { origin: p(0, 0), rotation: 17, handedness: 1 as const };
  for (const offset of [1e-8, 1e-14, 1e-15]) {
    const feature = p(Math.cos(angle) * offset - Math.sin(angle) * 4, Math.sin(angle) * offset + Math.cos(angle) * 4);
    let dimension: ReturnType<typeof ordinateDimensionFromPoints>;
    try {
      dimension = ordinateDimensionFromPoints('x', rotated, feature, p(3, 7), 1);
    } catch (error) {
      assert.match(String(error), /precision|represent|coordinate|geometry/i);
      continue;
    }
    const layout = dimensionLayout(dimension);
    assert.equal(layout.kind, 'ordinate');
    if (layout.kind === 'ordinate') assert.ok(layout.measurement > 0, `accepted ${offset} as zero`);
  }
});

test('native authoritative tiny local ordinates are retained exactly or explicitly refused', () => {
  const rotated = { origin: p(0, 0), rotation: 17, handedness: 1 as const };
  const seed = ordinateDimensionFromPoints('x', rotated, p(-1, 4), p(3, 7), 1);
  for (const value of [0, 1e-300, 1e-15, 1e-14, 1e-8]) {
    const h = new History();
    try {
      h.execute({ type: 'add', entity: { ...seed, localFeature: p(value, 4), id: 'd', layerId: '0' } });
    } catch (error) {
      assert.match(String(error), /precision|represent|coordinate|geometry/i);
      continue;
    }
    const d = h.document.entities[0];
    assert.ok(d.kind === 'dimension' && d.mode === 'ordinate');
    assert.equal(d.localFeature.x, value);
    const layout = dimensionLayout(d);
    assert.equal(layout.kind, 'ordinate');
    if (layout.kind === 'ordinate') assert.equal(layout.measurement, value);
  }
});

test('selection and bounds include all three ordinate leader legs without filling gaps', async () => {
  const { selectInRegion } = await import('../src/selection.ts');
  const { bounds } = await import('../src/cad.ts');
  const h = new History();
  h.execute({ type: 'add', entity: { ...ordinateDimensionFromPoints('x', datum, p(5, 5), p(10, 5), 1), id: 'd', layerId: '0' } });
  const select = (point: { x: number; y: number }) => selectInRegion(h.document, p(point.x - .02, point.y - .02), p(point.x + .02, point.y + .02), 'crossing');
  for (const point of [p(5, 5.5), p(7.5, 5), p(10, 4.5)]) assert.deepEqual(select(point), ['d']);
  assert.deepEqual(select(p(7, 6)), []);
  const extent = bounds(h.document.entities)!;
  assert.ok(extent.minX <= 5 && extent.maxX >= 10 && extent.minY <= 4 && extent.maxY >= 6);
});


test('trusted current ordinate cannot bypass strict version 13 validation', () => {
  const h = new History();
  h.execute({ type: 'add', entity: { ...ordinateDimensionFromPoints('x', datum, p(5, 5), p(10, 5), 1), id: 'd', layerId: '0' } });
  const trusted = h.document.entities[0];
  assert.throws(() => validateDocument({ ...h.document, version: 13, entities: [trusted] }));
});

test('Auto exact 45-degree tie chooses Y while real near-ties choose their side', () => {
  const rotated = { origin: p(0, 0), rotation: 45, handedness: 1 as const };
  for (const [x, expected] of [[0, 'y'], [1e-14, 'y'], [-1e-14, 'x']] as const) {
    const dimension = ordinateDimensionFromPoints('auto', rotated, p(0, 0), p(x, 1), .1);
    assert.equal(dimension.axis, expected);
  }
});

test('block placement preserves cross-member ordinate spacing independently of source order', async () => {
  const { ordinateDimensionFromLocal } = await import('../src/dimensions.ts');
  const { projectedEntities } = await import('../src/blocks.ts');
  for (const reversed of [false, true]) for (const [position, spacing] of [[100, 1], [1e16, 1], [1e16, 4]] as const) {
    const h = new History();
    const dimension = { ...ordinateDimensionFromLocal('x', datum, p(spacing, 1e10), p(spacing, 2e10), 1e10), id: 'dim', layerId: '0' };
    const line = { kind: 'line' as const, id: 'line', layerId: '0', start: p(0, 1e10), end: p(0, 2e10) };
    const members = reversed ? [line, dimension] : [dimension, line];
    h.execute(members.map(entity => ({ type: 'add' as const, entity })));
    h.execute({ type: 'define-block', blockId: 'block', name: 'Block', basePoint: p(0, 0), sourceIds: members.map(entity => entity.id) });
    const before = h.document;
    if (position === 1e16 && spacing === 1) {
      assert.throws(() => h.execute({ type: 'add', entity: { kind: 'insert', id: 'instance', layerId: '0', blockId: 'block', position: p(position, 0), rotation: 0, scale: 1, handedness: 1 } }), /precision|represent|geometry|coordinate/i);
      assert.equal(h.document, before);
      continue;
    }
    h.execute({ type: 'add', entity: { kind: 'insert', id: 'instance', layerId: '0', blockId: 'block', position: p(position, 0), rotation: 0, scale: 1, handedness: 1 } });
    const membersOut = projectedEntities(h.document).find(group => group.owner.id === 'instance')!.members.map(member => member.entity);
    const d = membersOut.find(entity => entity.kind === 'dimension');
    const lineOut = membersOut.find(entity => entity.kind === 'line');
    assert.ok(d?.kind === 'dimension' && lineOut?.kind === 'line');
    const layout = dimensionLayout(d);
    assert.equal(layout.kind, 'ordinate');
    if (layout.kind === 'ordinate') assert.equal(layout.leader[0].x - lineOut.start.x, spacing);
  }
});

test('Auto distinguishes exact native local differences hidden by rounded large subtraction', async () => {
  const { ordinateDimensionFromLocal } = await import('../src/dimensions.ts');
  for (const [y, expected] of [[-1, 'x'], [0, 'y'], [1, 'y']] as const) {
    const dimension = ordinateDimensionFromLocal('auto', datum, p(0, y), p(1e16, 1e16), 1e14);
    assert.equal(dimension.axis, expected);
  }
});
