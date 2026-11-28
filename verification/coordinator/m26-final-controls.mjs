import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ordinateDimensionFromLocal, ordinateDimensionFromPoints, dimensionLayout } from '../../src/dimensions.ts';
import { reflectionFrame } from '../../src/reflection.ts';
import { transformPrimitive } from '../../src/transform.ts';

const p = (x, y) => ({ x, y });
const datum = { origin: p(0, 0), rotation: 0, handedness: 1 };
let auto = 0;
for (const [feature, expected] of [[p(0, -1), 'x'], [p(0, 0), 'y'], [p(0, 1), 'y'], [p(-1, 0), 'y'], [p(1, 0), 'x']]) {
  assert.equal(ordinateDimensionFromLocal('auto', datum, feature, p(1e16, 1e16), 1e10).axis, expected);
  auto++;
}
for (const rotation of [45, 135, 225, 315]) for (const handedness of [-1, 1]) {
  for (const leader of [p(0, 1), p(0, -1), p(1, 0), p(-1, 0)]) {
    assert.equal(ordinateDimensionFromPoints('auto', { ...datum, rotation, handedness }, p(0, 0), leader, .05).axis, 'y');
    auto++;
  }
}
for (const [x, expected] of [[-1e-14, 'x'], [1e-14, 'y']]) {
  assert.equal(ordinateDimensionFromPoints('auto', { ...datum, rotation: 45 }, p(0, 0), p(x, 1), .05).axis, expected);
  auto++;
}

let mirrors = 0;
for (const rotation of [0, 17, 90, 225]) for (const handedness of [-1, 1]) for (const axis of ['x', 'y']) {
  for (const origin of [p(0, 0), p(1000, -2000)]) for (const localLeader of [p(5, 9), p(-3, 9), p(5, 4)]) {
    for (const heading of [0, 17, 90]) {
      const source = { ...ordinateDimensionFromLocal(axis, { origin, rotation, handedness }, p(-3, 4), localLeader, 1), id: 'probe', layerId: '0' };
      const radians = heading * Math.PI / 180;
      const u = p(Math.cos(radians), Math.sin(radians));
      const frame = reflectionFrame(p(0, 0), u);
      const reflected = transformPrimitive(source, frame.project, 1, 0, -1, frame);
      const before = dimensionLayout(source), after = dimensionLayout(reflected);
      assert.equal(after.measurement, before.measurement);
      assert.deepEqual(reflected.localFeature, source.localFeature);
      assert.equal(after.leader.length, before.leader.length);
      for (let index = 0; index < before.leader.length; index++) {
        const point = before.leader[index], t = point.x * u.x + point.y * u.y;
        const expected = p(2 * t * u.x - point.x, 2 * t * u.y - point.y);
        assert.ok(Math.hypot(after.leader[index].x - expected.x, after.leader[index].y - expected.y) < 1e-9);
      }
      mirrors++;
    }
  }
}

const boundary = [];
const radians = 17 * Math.PI / 180;
for (const x of [0, 1e-15, 1e-14, 1e-8]) {
  const feature = p(Math.cos(radians) * x - Math.sin(radians) * 4, Math.sin(radians) * x + Math.cos(radians) * 4);
  const dimension = ordinateDimensionFromPoints('x', { ...datum, rotation: 17 }, feature, p(3, 7), 1);
  const measurement = dimensionLayout(dimension).measurement;
  assert.equal(measurement === 0, x === 0);
  boundary.push({ requestedLocalX: x, sourceWorld: feature, actualLocal: dimension.localFeature, measurement });
}
const sourceFiles = ['src/dimensions.ts', 'src/angles.ts', 'src/transform.ts', 'src/analytic.ts', 'src/block-placement.ts', 'src/reflection.ts'];
console.log(JSON.stringify({
  passed: { auto, mirrors, boundary: boundary.length }, failed: 0, boundary,
  sourceFiles: sourceFiles.map(path => ({ path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') })),
}, null, 2));
