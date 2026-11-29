import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { dimensionLayout } from '../src/dimensions.ts';
import { LinearDimensionSeries } from '../src/dimension-series.ts';

const p = (x: number, y: number) => ({ x, y });
const near = (actual: number, expected: number, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
function setup() {
  const h = new History();
  h.execute({ type: 'put-layer', layer: { id: 'source', name: 'Source', color: '#ff0000', visible: true, locked: false } });
  h.execute({ type: 'add', entity: { kind: 'dimension', mode: 'linear', id: 'base', layerId: 'source', start: p(0, 0), end: p(3, 4), placement: p(0, 8), angle: 0, textHeight: 1, fontId: 'noto-sans-regular-5.3.0' } });
  return h;
}
function row(h: History, id: string) {
  const item = h.document.entities.find(e => e.id === id);
  assert.ok(item?.kind === 'dimension' && item.mode === 'linear');
  return item;
}

test('continued off-axis targets use fixed source axis and same source line', () => {
  const h = setup();
  const series = new LinearDimensionSeries(h, 'continued', 'base', 'second');
  series.add(p(8, 10), 'one', { properties: 'inherit' });
  series.add(p(12, -2), 'two', { properties: 'inherit' });
  const first = row(h, 'one'), second = row(h, 'two');
  assert.deepEqual(first.start, p(3, 4)); assert.deepEqual(first.end, p(8, 10));
  assert.deepEqual(second.start, p(8, 10)); assert.deepEqual(second.end, p(12, -2));
  near(dimensionLayout(first).measurement, 5); near(dimensionLayout(second).measurement, 4);
  for (const d of [first, second]) {
    const layout = dimensionLayout(d); assert.equal(layout.kind, 'span'); assert.equal(layout.dimensionLine.kind, 'segment');
    if (layout.dimensionLine.kind === 'segment') { near(layout.dimensionLine.start.y, 8); near(layout.dimensionLine.end.y, 8); }
    assert.equal(d.layerId, 'source'); near(d.textHeight, 1);
  }
});

test('baseline retains selected source origin and offsets each accepted row', () => {
  const h = setup();
  const series = new LinearDimensionSeries(h, 'baseline', 'base', 'first');
  series.add(p(8, 10), 'one', { properties: 'inherit', spacing: 3, side: 'positive' });
  series.add(p(12, -2), 'two', { properties: 'inherit', spacing: 3, side: 'positive' });
  const first = row(h, 'one'), second = row(h, 'two');
  assert.deepEqual(first.start, p(0, 0)); assert.deepEqual(second.start, p(0, 0));
  near(dimensionLayout(first).measurement, 8); near(dimensionLayout(second).measurement, 12);
  for (const [d, y] of [[first, 11], [second, 14]] as const) {
    const layout = dimensionLayout(d); assert.equal(layout.kind, 'span'); assert.equal(layout.dimensionLine.kind, 'segment');
    if (layout.dimensionLine.kind === 'segment') { near(layout.dimensionLine.start.y, y); near(layout.dimensionLine.end.y, y); }
  }
  assert.deepEqual(parseDocument(serializeDocument(h.document)), h.document);
});

test('session undo owns only its latest row and invalid work preserves redo', () => {
  const h = setup();
  const series = new LinearDimensionSeries(h, 'continued', 'base', 'second');
  assert.equal(series.undo(), false);
  assert.ok(h.document.entities.some(e => e.id === 'base'));
  series.add(p(8, 10), 'one', { properties: 'inherit' });
  series.add(p(12, -2), 'two', { properties: 'inherit' });
  series.undo();
  assert.deepEqual(series.anchor, p(8, 10));
  assert.ok(h.document.entities.some(e => e.id === 'one'));
  assert.ok(!h.document.entities.some(e => e.id === 'two'));
  const before = h.document, revision = h.revision;
  assert.throws(() => series.add(p(Infinity, 0), 'bad', { properties: 'inherit' }));
  assert.equal(h.document, before); assert.equal(h.revision, revision); assert.equal(h.canRedo, true);
});

test('current properties use writable active layer even when source layer is locked', () => {
  const h = setup();
  h.execute({ type: 'put-layer', layer: { id: 'current', name: 'Current', color: '#0000ff', visible: true, locked: false } });
  h.execute({ type: 'activate-layer', id: 'current' });
  h.execute({ type: 'put-layer', layer: { id: 'source', name: 'Source', color: '#ff0000', visible: true, locked: true } });
  const series = new LinearDimensionSeries(h, 'continued', 'base', 'second');
  series.add(p(8, 10), 'one', { properties: 'current', textHeight: 2 });
  assert.equal(row(h, 'one').layerId, 'current'); near(row(h, 'one').textHeight, 2);
  const before = h.document, revision = h.revision;
  assert.throws(() => series.add(p(12, -2), 'two', { properties: 'inherit' }));
  assert.equal(h.document, before); assert.equal(h.revision, revision);
});

test('unrelated successful edit invalidates draft and cannot be undone by session', () => {
  const h = setup();
  const series = new LinearDimensionSeries(h, 'continued', 'base', 'second');
  series.add(p(8, 10), 'one', { properties: 'inherit' });
  h.execute({ type: 'rename', name: 'Changed' });
  const before = h.document, revision = h.revision;
  assert.equal(series.active, false);
  assert.equal(series.undo(), false);
  assert.equal(h.document, before); assert.equal(h.revision, revision);
  assert.equal(h.document.name, 'Changed');
});

test('no-op edit preserves active session but effective edit followed by global Undo never revives it', () => {
  const h = setup();
  const series = new LinearDimensionSeries(h, 'continued', 'base', 'second');
  h.execute({ type: 'rename', name: h.document.name });
  assert.equal(series.active, true);
  series.add(p(8, 10), 'one', { properties: 'inherit' });
  h.execute({ type: 'rename', name: 'Changed' });
  assert.equal(series.active, false);
  h.undo();
  assert.equal(series.active, false);
  const before = h.document;
  assert.equal(series.undo(), false);
  assert.equal(h.document, before);
});

test('session Undo stops truthfully at retained History capacity', () => {
  const h = setup();
  const series = new LinearDimensionSeries(h, 'continued', 'base', 'second');
  for (let i = 0; i < 102; i++) series.add(p(10 + i * 2, 10), `row-${i}`, { properties: 'inherit' });
  let count = 0;
  while (series.undo()) count++;
  assert.equal(count, 100);
  assert.equal(series.canUndo, false);
  const before = h.document;
  assert.equal(series.undo(), false);
  assert.equal(h.document, before);
  assert.ok(h.document.entities.some(e => e.id === 'base'));
});

test('oblique fixed axis preserves source line and signed projection under translation', () => {
  const u = p(Math.sqrt(3) / 2, .5), n = p(-.5, Math.sqrt(3) / 2);
  for (const offset of [p(0, 0), p(1e9, -1e9)]) {
    const at = (x: number, y: number) => p(offset.x + x, offset.y + y);
    const h = new History();
    try {
      h.execute({ type: 'add', entity: { kind: 'dimension', mode: 'linear', id: 'base', layerId: '0', start: at(0, 0), end: at(3, 4), placement: at(0, 8), angle: 30, textHeight: 1, fontId: 'noto-sans-regular-5.3.0' } });
      const series = new LinearDimensionSeries(h, 'continued', 'base', 'second');
      series.add(at(8, 10), 'one', { properties: 'inherit' });
    } catch (error) {
      assert.notEqual(offset.x, 0, 'ordinary near-origin geometry must succeed');
      assert.match(String(error), /precision|represent/i);
      assert.ok(!h.document.entities.some(e => e.id === 'one'));
      continue;
    }
    const d = row(h, 'one'), layout = dimensionLayout(d);
    near(layout.measurement, 5 * u.x + 6 * u.y, 1e-6);
    assert.equal(layout.kind, 'span'); assert.equal(layout.dimensionLine.kind, 'segment');
    if (layout.dimensionLine.kind === 'segment') {
      for (const q of [layout.dimensionLine.start, layout.dimensionLine.end]) {
        near((q.x - offset.x) * n.x + (q.y - offset.y) * n.y, 8 * n.y, 1e-6);
      }
    }
  }
});

test('translated scaled oblique geometry remains usable without normal drift', () => {
  const origin = p(1e9, -1e9), scale = 100;
  const at = (x: number, y: number) => p(origin.x + scale * x, origin.y + scale * y);
  const h = new History();
  h.execute({ type: 'add', entity: { kind: 'dimension', mode: 'linear', id: 'base', layerId: '0', start: at(0, 0), end: at(3, 4), placement: at(0, 8), angle: 30, textHeight: 100, fontId: 'noto-sans-regular-5.3.0' } });
  const series = new LinearDimensionSeries(h, 'continued', 'base', 'second');
  series.add(at(8, 10), 'one', { properties: 'inherit' });
  const layout = dimensionLayout(row(h, 'one'));
  near(layout.measurement, scale * (5 * Math.sqrt(3) / 2 + 3), 1e-5);
  assert.equal(layout.kind, 'span'); assert.equal(layout.dimensionLine.kind, 'segment');
  if (layout.dimensionLine.kind === 'segment') for (const q of [layout.dimensionLine.start, layout.dimensionLine.end]) {
    near(-(q.x - origin.x) / 2 + (q.y - origin.y) * Math.sqrt(3) / 2, 400 * Math.sqrt(3), 1e-5);
  }
});

test('Auto baseline side uses semantic zero and preserves genuine signed source offsets', () => {
  const angle = 17 * Math.PI / 180, u = p(Math.cos(angle), Math.sin(angle)), n = p(-u.y, u.x);
  for (const offset of [0, 1e-6, -1e-6]) {
    const h = new History();
    h.execute({ type: 'add', entity: { kind: 'dimension', mode: 'linear', id: 'base', layerId: '0', start: p(0, 0), end: p(101 * u.x, 101 * u.y), placement: p(offset * n.x, offset * n.y), angle: 17, textHeight: 1, fontId: 'noto-sans-regular-5.3.0' } });
    const series = new LinearDimensionSeries(h, 'baseline', 'base', 'second');
    series.add(p(150 * u.x, 150 * u.y), 'one', { properties: 'inherit', spacing: 5, side: 'auto' });
    const layout = dimensionLayout(row(h, 'one'));
    assert.equal(layout.kind, 'span'); assert.equal(layout.dimensionLine.kind, 'segment');
    if (layout.dimensionLine.kind === 'segment') {
      const q = layout.dimensionLine.start;
      near(q.x * n.x + q.y * n.y, offset + (offset < 0 ? -5 : 5), 1e-8);
    }
  }
});
