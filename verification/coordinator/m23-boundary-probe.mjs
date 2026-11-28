import { radialDimensionFromSource, dimensionLayout } from '../../src/dimensions.ts';
import { radialSourceFrame } from '../../src/radial-source.ts';
import { angleComponents } from '../../src/angles.ts';

const result = { arcEndpoints: { passed: 0, failures: [] }, consumedGaps: { passed: 0, failures: [] }, polylineEndpoints: { passed: 0, failures: [] } };
function check(group, facts, source, placement, extension) {
  try {
    const layout = dimensionLayout(radialDimensionFromSource('radius', source, placement, 1, extension));
    if (layout.arcExtensions.length) throw Error('Spurious extension');
    group.passed++;
  } catch (error) { group.failures.push({ ...facts, source, error: error.message }); }
}
for (const center of [{ x: 0, y: 0 }, { x: 1000, y: -2000 }])
for (const startAngle of [0, 2, 13, 37, 89, 123, 271, 350])
for (const signedSweepAngle of [17, 73, 180, 270, -17, -73, -180, -270])
for (const endpoint of [0, 1])
for (const scale of [1, 2]) {
  const source = { kind: 'arc', center, radius: 10, startAngle, signedSweepAngle };
  const u = angleComponents(startAngle + signedSweepAngle * endpoint);
  const placement = { x: center.x + u.x * 10 * scale, y: center.y + u.y * 10 * scale };
  check(result.arcEndpoints, { endpoint, scale }, source, placement);
}
for (const startAngle of [0, 13, 37, 89, 123, 271, 350])
for (const signedSweepAngle of [17, 73, 180, 270, -17, -73, -180, -270])
for (const fraction of [.2, .4, .6, .8]) {
  const radius = 10, center = { x: 0, y: 0 };
  const missing = 360 - Math.abs(signedSweepAngle), offset = missing * fraction;
  const angle = startAngle + signedSweepAngle + Math.sign(signedSweepAngle) * offset;
  const u = angleComponents(angle), source = { kind: 'arc', center, radius, startAngle, signedSweepAngle };
  const gap = radius * Math.min(offset, missing - offset) * Math.PI / 180;
  check(result.consumedGaps, { fraction, gap }, source, { x: 20 * u.x, y: 20 * u.y }, { enabled: true, gap });
}
for (const start of [{ x: 0, y: 0 }, { x: 1000, y: -2000 }])
for (const rotation of [0, 2, 13, 37, 89, 123, 271, 350])
for (const bulge of [.001, .1, .5, 2, -.001, -.1, -.5, -2])
for (const endpoint of [0, 1])
for (const scale of [1, 2]) {
  const u = angleComponents(rotation), end = { x: start.x + 10 * u.x, y: start.y + 10 * u.y };
  const source = { kind: 'polyline-arc', start, end, bulge };
  try {
    const frame = radialSourceFrame(source), p = endpoint ? end : start;
    const placement = scale === 1 ? p : {
      x: frame.center.x + (p.x - frame.center.x) * scale,
      y: frame.center.y + (p.y - frame.center.y) * scale,
    };
    check(result.polylineEndpoints, { endpoint, scale, rotation }, source, placement);
  } catch (error) { result.polylineEndpoints.failures.push({ source, endpoint, scale, sourceFrameError: error.message }); }
}
console.log(JSON.stringify(result, null, 2));
if (Object.values(result).some(group => group.failures.length)) process.exitCode = 1;
