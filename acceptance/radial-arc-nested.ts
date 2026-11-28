import assert from 'node:assert/strict';
import { History } from '../src/cad.ts';
import { projectedEntities } from '../src/blocks.ts';
import { dimensionLayout, radialDimensionFromSource } from '../src/dimensions.ts';

const p = (x: number, y: number) => ({ x, y });
const near = (x: number, expected: number) => assert.ok(Math.abs(x - expected) < 1e-8, `${x} != ${expected}`);
const h = new History();
const dimension = radialDimensionFromSource('radius', {
  kind: 'arc', center: p(0, 0), radius: 10, startAngle: 0, signedSweepAngle: 90,
}, p(-1, -1), 1);
h.execute({ type: 'add', entity: { ...dimension, id: 'd', layerId: '0' } });
h.execute({ type: 'define-block', blockId: 'inner', name: 'Inner', basePoint: p(0, 0), sourceIds: ['d'] });
h.execute({ type: 'add', entity: { kind: 'insert', id: 'nested', layerId: '0', blockId: 'inner', position: p(10, 20), rotation: 90, scale: 2, handedness: -1 } });
h.execute({ type: 'define-block', blockId: 'outer', name: 'Outer', basePoint: p(0, 0), sourceIds: ['nested'] });
h.execute({ type: 'add', entity: { kind: 'insert', id: 'top', layerId: '0', blockId: 'outer', position: p(100, 200), rotation: 0, scale: 1, handedness: 1 } });
const group = projectedEntities(h.document).find(item => item.owner.id === 'top')!;
const leaf = group.members[0].entity;
assert.ok(leaf.kind === 'dimension' && leaf.mode === 'radius' && leaf.source.kind === 'arc');
near(leaf.source.center.x, 110); near(leaf.source.center.y, 220); near(leaf.source.radius, 20);
near(leaf.source.startAngle, 90); near(leaf.source.signedSweepAngle, -90);
near(leaf.placement.x, 108); near(leaf.placement.y, 218);
const layout = dimensionLayout(leaf);
near(layout.measurement, 20);
assert.equal(layout.label.text, 'R20');
assert.equal(layout.arcExtensions.length, 1);
assert.ok([layout.arcExtensions[0].start, layout.arcExtensions[0].end].some(q => Math.hypot(q.x - 110, q.y - 240) < 1e-8));
let id = 0;
const result = h.explodeEntities(['top'], () => `piece-${++id}`);
assert.equal(result.pieceIds.length, 1);
const after = projectedEntities(h.document).find(item => item.owner.id === result.pieceIds[0])!.members[0].entity;
assert.ok(after.kind === 'dimension');
assert.deepEqual(dimensionLayout(after), layout);
console.log('PASS nested reflected ARC dimension center(110,220), r20, start90/sweep−90, placement(108,218), source-first continuation and one-level Explode');
