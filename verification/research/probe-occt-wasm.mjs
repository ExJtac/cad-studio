import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const entry = process.argv[2];
if (!entry) throw new Error('Pass the extracted occt-wasm dist/index.js path. This probe does not install dependencies.');
const { OcctKernel } = await import(pathToFileURL(resolve(entry)).href);
const kernel = await OcctKernel.init();
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) <= Math.max(1, Math.abs(expected)) * 1e-9, `${actual} != ${expected}`);
try {
  assert.equal(kernel.shapeCount, 0);
  const box = kernel.makeBox(10, 20, 30);
  const moved = kernel.translate(box, 5, 0, 0);
  const union = kernel.fuse(box, moved);
  const intersection = kernel.common(box, moved);
  const difference = kernel.cut(box, moved);
  const cylinder = kernel.makeCylinder(3, 10);
  for (const [label, shape, volume] of [['box', box, 6000], ['translated', moved, 6000], ['union', union, 9000], ['intersection', intersection, 3000], ['difference', difference, 3000], ['cylinder', cylinder, 90 * Math.PI]]) {
    assert.equal(kernel.isValid(shape), true, `${label} validity`);
    near(kernel.getVolume(shape), volume);
    console.log(JSON.stringify({ label, valid: true, volume: kernel.getVolume(shape), bounds: kernel.getBoundingBox(shape) }));
  }
  near(kernel.getSurfaceArea(box), 2200);
  const step = kernel.exportStep(union);
  assert.ok(step.startsWith('ISO-10303-21;'));
  const restored = kernel.importStep(step);
  assert.equal(kernel.isValid(restored), true);
  near(kernel.getVolume(restored), 9000);
  console.log(JSON.stringify({ stepSelfRoundtrip: true, bytes: Buffer.byteLength(step), independentConsumer: false }));
  const mark = kernel.checkpoint();
  const count = kernel.shapeCount;
  const temporary = kernel.makeBox(1, 2, 3);
  assert.equal(kernel.shapeCount, count + 1);
  kernel.releaseSince(mark);
  assert.equal(kernel.shapeCount, count);
  assert.throws(() => kernel.getVolume(temporary));
  assert.throws(() => kernel.makeBox(0, 1, 1));
  assert.equal(kernel.shapeCount, count);
  near(kernel.getVolume(box), 6000);
  kernel.releaseAll();
  assert.equal(kernel.shapeCount, 0);
  console.log('PASS analytic primitives/booleans, kernel validity, STEP self-roundtrip, explicit handle cleanup, invalid handle/dimension recovery');
} finally {
  kernel[Symbol.dispose]();
}
