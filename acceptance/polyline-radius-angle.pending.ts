import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PolylineDraft, polylineArcByRadiusAngle} from '../src/polyline-draft.ts';
import {History, parseDocument, serializeDocument} from '../src/cad.ts';

const p = (x: number, y: number) => ({x, y});
const near = (actual: number, expected: number, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);

function check(start: {x: number; y: number}, radius: number, angle: number, direction: {x: number; y: number}) {
  const segment = polylineArcByRadiusAngle(start, radius, angle, direction);
  assert.deepEqual(segment.start, start);
  near(4 * Math.atan(segment.bulge) * 180 / Math.PI, angle);
  const dx = segment.end.x - start.x, dy = segment.end.y - start.y;
  const chord = Math.hypot(dx, dy);
  near(chord, 2 * radius * Math.sin(Math.abs(angle) * Math.PI / 360), radius * 1e-8);
  near(chord * (1 + segment.bulge ** 2) / (4 * Math.abs(segment.bulge)), radius, radius * 1e-8);
  const vx = direction.x - start.x, vy = direction.y - start.y;
  near(dx * vy - dy * vx, 0, chord * Math.hypot(vx, vy) * 1e-8);
  assert.ok(dx * vx + dy * vy > 0);
  return segment;
}

test('positive radius and signed angle preserve chord direction, native radius and branch', () => {
  for (const angle of [30, -30, 90, -90, 180, -180, 270, -270, 359.9]) {
    for (const direction of [p(1, 0), p(0, 2), p(-3, 4)]) check(p(0, 0), 10, angle, direction);
  }
  const minor = check(p(0, 0), 10, 90, p(1, 0));
  near(minor.end.x, 10 * Math.SQRT2);
  near(minor.end.y, 0);
  near(minor.bulge, Math.SQRT2 - 1);
});

test('invalid radius, angle and direction refuse without disturbing the existing draft', () => {
  const draft = new PolylineDraft(p(0, 0));
  draft.append({kind: 'line', end: p(1, 0)});
  const before = draft.vertices;
  for (const [radius, angle, direction] of [[0, 90, p(2, 0)], [-1, 90, p(2, 0)], [Infinity, 90, p(2, 0)], [1, 0, p(2, 0)], [1, 360, p(2, 0)], [1, Infinity, p(2, 0)], [1, 90, p(1, 0)]] as const) {
    assert.throws(() => draft.append({kind: 'radius-angle', radius, angle, directionPoint: direction}));
    assert.deepEqual(draft.vertices, before);
  }
  draft.append({kind: 'radius-angle', radius: 10, angle: -90, directionPoint: p(2, 0)});
  const history = new History();
  history.execute({type: 'add', entity: {...draft.finish('open'), id: 'p', layerId: '0'}});
  assert.deepEqual(parseDocument(serializeDocument(history.document)), history.document);
  history.undo();
  assert.equal(history.document.entities.length, 0);
});

test('small and translated representable radius-angle arcs retain geometry', () => {
  check(p(0, 0), 1e-6, -90, p(1e-6, 0));
  check(p(1e9, -1e9), 100, 90, p(1e9 + 10, -1e9));
});
