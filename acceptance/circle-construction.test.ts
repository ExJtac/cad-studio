import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { circleFromRadius, circleFromDiameter, circleFromDiameterEndpoints, circleThroughPoints } from '../src/circle.ts';

const p = (x: number, y: number) => ({ x, y });
const near = (actual: number, expected: number, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

test('center diameter is half the stated diameter and radius remains unchanged', () => {
  assert.deepEqual(circleFromRadius(p(2, 3), 10), { kind: 'circle', center: p(2, 3), radius: 10 });
  assert.deepEqual(circleFromDiameter(p(2, 3), 10), { kind: 'circle', center: p(2, 3), radius: 5 });
  for (const d of [0, -1, Infinity, NaN]) assert.throws(() => circleFromDiameter(p(0, 0), d));
});

test('opposite diameter endpoints yield the same physical circle in either order', () => {
  const a = p(-2, 1), b = p(4, 9);
  for (const [first, second] of [[a, b], [b, a]]) {
    const circle = circleFromDiameterEndpoints(first, second);
    near(circle.center.x, 1); near(circle.center.y, 5); near(circle.radius, 5);
  }
  assert.throws(() => circleFromDiameterEndpoints(a, a));
});

test('three circumference constraints give the same circle for all six permutations', () => {
  const points = [p(0, 0), p(4, 0), p(0, 3)];
  for (const [i, j, k] of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]) {
    const circle = circleThroughPoints(points[i], points[j], points[k]);
    near(circle.center.x, 2); near(circle.center.y, 1.5); near(circle.radius, 2.5);
    for (const q of points) near(Math.hypot(q.x - circle.center.x, q.y - circle.center.y), circle.radius);
  }
});

test('shallow triangle retains its finite circumcircle and does not flatten', () => {
  const circle = circleThroughPoints(p(0, 0), p(10, 0), p(5, .01));
  near(circle.center.x, 5); near(circle.center.y, -1249.995, 1e-8);
  near(circle.radius, 1250.005, 1e-8);
  const dyadic = circleThroughPoints(p(-1, 0), p(1, 0), p(0, 2 ** -20));
  near(dyadic.center.y, -(2 ** 19) + 2 ** -21, 1e-8);
  assert.throws(() => circleThroughPoints(p(0, 0), p(10, 0), p(5, .0001)), /precision|represent/i);
});

test('translated circumcircle and reversed diameter preserve independent incidence', () => {
  const at = (x: number, y: number) => p(1e9 + 100 * x, -1e9 + 100 * y);
  const circle = circleThroughPoints(at(0,0), at(4,0), at(0,3));
  near(circle.center.x, 1e9 + 200, 1e-6); near(circle.center.y, -1e9 + 150, 1e-6); near(circle.radius, 250, 1e-6);
  const diameter = circleFromDiameterEndpoints(at(4,0), at(0,0));
  near(diameter.center.x, 1e9 + 200, 1e-6); near(diameter.radius, 200, 1e-6);
});

test('repeated and collinear points refuse; History invalid add is atomic and preserves redo', () => {
  const a = p(0,0), b = p(4,0);
  assert.throws(() => circleThroughPoints(a, a, b));
  assert.throws(() => circleThroughPoints(a, b, p(2,0)));
  const h = new History();
  h.execute({ type: 'add', entity: { ...circleFromDiameter(p(0,0), 10), id: 'c', layerId: '0' } });
  h.execute({ type: 'rename', name: 'Changed' }); h.undo();
  const before = h.document, revision = h.revision;
  assert.throws(() => h.execute({ type: 'add', entity: { kind: 'circle', center: p(0,0), radius: 0, id: 'bad', layerId: '0' } }));
  assert.equal(h.document, before); assert.equal(h.revision, revision); assert.equal(h.canRedo, true);
  assert.deepEqual(parseDocument(serializeDocument(h.document)), h.document);
});
