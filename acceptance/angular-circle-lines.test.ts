import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { angularDimensionFromSource, dimensionLayout } from '../src/dimensions.ts';

const p = (x: number, y: number) => ({ x, y });
const near = (actual: number, expected: number, tolerance = 1e-8) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
};
const circle = { kind: 'circle-angle' as const, center: p(0, 0), radius: 10, firstAngle: 0, second: p(0, 25) };
const crossing = {
  kind: 'line-pair' as const,
  first: { start: p(-10, 0), end: p(10, 0) },
  second: { start: p(0, -10), end: p(0, 10) },
};

test('circle first rim angle and off-circle second point select minor and reflex sectors', () => {
  for (const [placement, expected] of [[p(10, 10), 90], [p(-10, -10), 270]] as const) {
    const dimension = angularDimensionFromSource(circle, placement, 2);
    const layout = dimensionLayout(dimension);
    near(layout.measurement, expected);
    assert.equal(layout.label.text, `${expected}°`);
    assert.equal(layout.dimensionLine.kind, 'arc');
    assert.deepEqual(dimension.source, circle);
  }
});

test('orthogonal finite line pair selects each physical quadrant independently of endpoint order', () => {
  for (const reverseFirst of [false, true]) for (const reverseSecond of [false, true]) {
    const flip = (line: typeof crossing.first, reverse: boolean) => reverse ? { start: line.end, end: line.start } : line;
    const source = { ...crossing, first: flip(crossing.first, reverseFirst), second: flip(crossing.second, reverseSecond) };
    for (const placement of [p(5, 5), p(-5, 5), p(-5, -5), p(5, -5)]) {
      const dimension = angularDimensionFromSource(source, placement, 1);
      const layout = dimensionLayout(dimension);
      near(layout.measurement, 90);
      assert.equal(layout.dimensionLine.kind, 'arc');
      if (layout.dimensionLine.kind === 'arc') {
        near(layout.dimensionLine.center.x, 0);
        near(layout.dimensionLine.center.y, 0);
        near(layout.dimensionLine.radius, Math.sqrt(50));
        const middle = (layout.dimensionLine.startAngle + layout.dimensionLine.sweepAngle / 2) * Math.PI / 180;
        assert.ok(Math.cos(middle) * placement.x > 0 && Math.sin(middle) * placement.y > 0, 'dimension arc lies in selected physical sector');
      }
      assert.equal(layout.extensions.length, 0);
      assert.deepEqual(dimension.source, source);
    }
  }
});

test('oblique support lines retain independent acute and obtuse angle values', () => {
  const source = { ...crossing, second: { start: p(-6, -8), end: p(6, 8) } };
  near(dimensionLayout(angularDimensionFromSource(source, p(10, 4), 1)).measurement, 53.13010235415598);
  near(dimensionLayout(angularDimensionFromSource(source, p(-10, 4), 1)).measurement, 126.86989764584402);
});

test('invalid parallel, coincident and boundary line pairs preserve history and redo', () => {
  const h = new History(); h.execute({ type: 'rename', name: 'changed' }); h.undo();
  const before = h.document, revision = h.revision;
  for (const [source, placement] of [
    [{ ...crossing, second: { start: p(0, 2), end: p(10, 2) } }, p(1, 1)],
    [{ ...crossing, second: { start: p(2, 0), end: p(8, 0) } }, p(1, 1)],
    [crossing, p(1, 0)], [crossing, p(0, 0)],
  ] as const) {
    assert.throws(() => h.execute({ type: 'add', entity: { ...angularDimensionFromSource(source, placement, 1), id: 'bad', layerId: '0' } }));
    assert.equal(h.document, before); assert.equal(h.revision, revision); assert.equal(h.canRedo, true);
  }
});

test('genuine v12 drawing and immutable DWG report migrate unchanged', () => {
  const old = JSON.parse(readFileSync('acceptance/fixtures/m24-produced-v12.cadstudio', 'utf8'));
  const drawing = parseDocument(JSON.stringify(old));
  assert.equal(drawing.version, 20);
  assert.deepEqual(JSON.parse(JSON.stringify(drawing.dwgImport)), old.dwgImport);
  assert.deepEqual(drawing.entities, old.entities);
  assert.deepEqual(drawing.layers, old.layers);
  assert.equal(drawing.units, old.units);
  assert.deepEqual(parseDocument(serializeDocument(drawing)), drawing);
});

test('finite edge extensions connect actual dimension-ray hit to the nearest endpoint', () => {
  const source = {
    kind: 'line-pair' as const,
    first: { start: p(2, 0), end: p(8, 0) },
    second: { start: p(0, 3), end: p(0, 9) },
  };
  const inside = dimensionLayout(angularDimensionFromSource(source, p(5, 5), 1));
  assert.equal(inside.extensions.length, 0);
  const outside = dimensionLayout(angularDimensionFromSource(source, p(-5, -5), 1));
  assert.equal(outside.extensions.length, 2);
  const contains = (segment: readonly { x: number; y: number }[], target: { x: number; y: number }) =>
    segment.some(point => Math.hypot(point.x - target.x, point.y - target.y) < 1e-8);
  assert.ok(outside.extensions.some(segment => contains(segment, p(2, 0)) && contains(segment, p(-Math.sqrt(50), 0))));
  assert.ok(outside.extensions.some(segment => contains(segment, p(0, 3)) && contains(segment, p(0, -Math.sqrt(50)))));
});

test('circle first pick projects direction to rim and rejects center', async () => {
  const { angularCircleFirstAngle } = await import('../src/dimensions.ts');
  const source = { center: p(3, 4), radius: 10 };
  near(angularCircleFirstAngle(source, p(33, 4)), 0);
  near(angularCircleFirstAngle(source, p(3, -96)), 270);
  assert.throws(() => angularCircleFirstAngle(source, source.center), /center|vertex|ray/i);
});

test('finite-edge interval classification preserves local extensions despite distant opposite endpoint', () => {
  for (const reversed of [false, true]) for (const swapped of [false, true]) {
    const remote = { start: p(1, 0), end: p(1e16, 0) };
    const finite = { start: p(0, -10), end: p(0, 10) };
    const first = reversed ? { start: remote.end, end: remote.start } : remote;
    const source = { kind: 'line-pair' as const, first: swapped ? finite : first, second: swapped ? first : finite };
    const outside = dimensionLayout(angularDimensionFromSource(source, p(.3, .4), .1));
    near(outside.measurement, 90);
    assert.equal(outside.extensions.length, 1);
    assert.ok(outside.extensions[0].some(point => Math.hypot(point.x - 1, point.y) < 1e-9));
    assert.ok(outside.extensions[0].some(point => Math.hypot(point.x - .5, point.y) < 1e-9));
    const contact = dimensionLayout(angularDimensionFromSource(source, p(.6, .8), .1));
    assert.equal(contact.extensions.length, 0);
    const tiny = dimensionLayout(angularDimensionFromSource(source, p(.6 * (1 - 1e-8), .8 * (1 - 1e-8)), .1));
    assert.equal(tiny.extensions.length, 1);
    assert.ok(Math.abs(tiny.extensions[0][0].x - tiny.extensions[0][1].x) > 1e-9);
  }
});

test('line-pair snapshot survives source edits and deletion with undo', () => {
  const h = new History();
  h.execute([
    { type: 'add', entity: { kind: 'line', id: 'first', layerId: '0', ...crossing.first } },
    { type: 'add', entity: { kind: 'line', id: 'second', layerId: '0', ...crossing.second } },
    { type: 'add', entity: { ...angularDimensionFromSource(crossing, p(5, 5), 1), id: 'angular', layerId: '0' } },
  ]);
  const saved = h.document.entities.find(entity => entity.id === 'angular');
  h.execute({ type: 'edit-geometry', id: 'first', geometry: { kind: 'line', start: p(10, 2), end: p(20, 2) } });
  assert.deepEqual(h.document.entities.find(entity => entity.id === 'angular'), saved);
  h.execute({ type: 'delete', ids: ['second'] });
  assert.deepEqual(h.document.entities.find(entity => entity.id === 'angular'), saved);
  h.undo(); h.undo();
  assert.deepEqual(h.document.entities.find(entity => entity.id === 'angular'), saved);
});

test('mirrored nested line-pair angle keeps reflected physical sector after one-level explode', async () => {
  const { projectedEntities } = await import('../src/blocks.ts');
  const h = new History();
  h.execute({ type: 'add', entity: { ...angularDimensionFromSource(crossing, p(5, 5), 1), id: 'd', layerId: '0' } });
  h.execute({ type: 'define-block', blockId: 'inner', name: 'Inner', basePoint: p(0, 0), sourceIds: ['d'] });
  h.execute({ type: 'add', entity: { kind: 'insert', id: 'nested', layerId: '0', blockId: 'inner', position: p(10, 20), rotation: 0, scale: 2, handedness: -1 } });
  h.execute({ type: 'define-block', blockId: 'outer', name: 'Outer', basePoint: p(0, 0), sourceIds: ['nested'] });
  h.execute({ type: 'add', entity: { kind: 'insert', id: 'top', layerId: '0', blockId: 'outer', position: p(100, 200), rotation: 0, scale: 1, handedness: 1 } });
  const leaf = projectedEntities(h.document).find(group => group.owner.id === 'top')!.members[0].entity;
  assert.ok(leaf.kind === 'dimension');
  const before = dimensionLayout(leaf);
  near(before.measurement, 90);
  assert.equal(before.dimensionLine.kind, 'arc');
  if (before.dimensionLine.kind === 'arc') {
    near(before.dimensionLine.center.x, 110); near(before.dimensionLine.center.y, 220);
    near(before.dimensionLine.startAngle, 270); near(before.dimensionLine.sweepAngle, 90);
  }
  let id = 0;
  const result = h.explodeEntities(['top'], () => `piece-${++id}`);
  const exploded = projectedEntities(h.document).find(group => group.owner.id === result.pieceIds[0])!.members[0].entity;
  assert.ok(exploded.kind === 'dimension');
  assert.deepEqual(dimensionLayout(exploded), before);
});

test('mirror accepts finite source endpoints at virtual vertex and preserves reflected sector', () => {
  const source = {
    kind: 'line-pair' as const,
    first: { start: p(0, 0), end: p(10, 0) },
    second: { start: p(0, 0), end: p(0, 10) },
  };
  const h = new History();
  h.execute({ type: 'add', entity: { ...angularDimensionFromSource(source, p(5, 5), 1), id: 'd', layerId: '0' } });
  h.execute({ type: 'mirror', copies: [{ id: 'd', newId: 'reflected' }], axisStart: p(0, -1), axisEnd: p(0, 1) });
  const reflected = h.document.entities.find(entity => entity.id === 'reflected');
  assert.ok(reflected?.kind === 'dimension');
  const layout = dimensionLayout(reflected);
  near(layout.measurement, 90);
  assert.equal(layout.dimensionLine.kind, 'arc');
  if (layout.dimensionLine.kind === 'arc') {
    near(layout.dimensionLine.startAngle, 90);
    near(layout.dimensionLine.sweepAngle, 90);
  }
});

test('large-radius local finite gap of four units is preserved', () => {
  for (const [radius, gap] of [[100, 4], [1e16, 4]] as const) {
    const source = {
      kind: 'line-pair' as const,
      first: { start: p(radius + gap, 0), end: p(radius + 100, 0) },
      second: { start: p(0, 0), end: p(0, 2 * radius) },
    };
    const layout = dimensionLayout(angularDimensionFromSource(source, p(.6 * radius, .8 * radius), radius / 100));
    assert.equal(layout.extensions.length, 1);
    const [first, second] = layout.extensions[0];
    near(Math.abs(first.x - second.x), 4);
    near(first.y, 0); near(second.y, 0);
  }
});

test('non-cardinal exact edge contact omits extension while real short excess remains', () => {
  const source = {
    kind: 'line-pair' as const,
    first: { start: p(0, 0), end: p(1, 1) },
    second: { start: p(0, 0), end: p(0, -10) },
  };
  const contact = dimensionLayout(angularDimensionFromSource(source, p(1, -1), .1));
  assert.equal(contact.extensions.length, 0);
  const excess = dimensionLayout(angularDimensionFromSource(source, p(1 + 1e-8, -1), .1));
  assert.equal(excess.extensions.length, 1);
  const [a, b] = excess.extensions[0];
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 1e-10);
});

test('noncardinal Pythagorean and irrational contacts omit only genuine zero extensions', () => {
  for (const [x, y] of [[1, 1], [2, 3], [3, 4], [5, 12]] as const) {
    const radius = Math.hypot(x, y);
    const source = {
      kind: 'line-pair' as const,
      first: { start: p(0, 0), end: p(x, y) },
      second: { start: p(0, 0), end: p(-100 * y, 100 * x) },
    };
    const contact = dimensionLayout(angularDimensionFromSource(source, p(0, radius), .1));
    assert.equal(contact.extensions.length, 0, `contact ${x},${y}`);
    const outside = dimensionLayout(angularDimensionFromSource(source, p(0, radius * (1 + 1e-8)), .1));
    assert.equal(outside.extensions.length, 1, `real excess ${x},${y}`);
  }
});
