import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, parseDocument, serializeDocument } from './cad.ts';
import { trimGeometry, extendGeometry } from './edge-edits.ts';
import { ellipsePointAt } from './ellipse.ts';

const p = (x: number, y: number) => ({ x, y });
const line = (a: {x:number;y:number}, b: {x:number;y:number}) => ({ kind: 'line' as const, start: a, end: b });
const full = { kind: 'ellipse' as const, center: p(0, 0), majorAxis: p(4, 0), ratio: .5, startParameter: 0, sweepParameter: 2 * Math.PI };
const quarter = { ...full, sweepParameter: Math.PI / 2 };
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);

test('ellipse target retains native intervals and finite line boundaries', () => {
  const cuts = [line(p(2, 0), p(2, 3)), line(p(2 * Math.sqrt(3), 0), p(2 * Math.sqrt(3), 3))];
  const pieces = trimGeometry(quarter, cuts, p(4 * Math.SQRT1_2, 2 * Math.SQRT1_2));
  assert.equal(pieces.length, 2);
  assert.ok(pieces.every(piece => piece.kind === 'ellipse'));
  if (pieces[0].kind !== 'ellipse' || pieces[1].kind !== 'ellipse') throw Error('Expected ellipses');
  near(pieces[0].startParameter, 0); near(pieces[0].sweepParameter, Math.PI / 6);
  near(pieces[1].startParameter, Math.PI / 3); near(pieces[1].sweepParameter, Math.PI / 6);
  assert.deepEqual(pieces[0].majorAxis, full.majorAxis);
  assert.throws(() => trimGeometry(quarter, [line(p(2, 3), p(2, 4))], p(3, 1)));
});

test('ellipse boundary cuts a line and respects tangent and miss', () => {
  const target = line(p(-6, 0), p(6, 0));
  assert.deepEqual(trimGeometry(target, [full], p(0, 0)), [line(p(-6, 0), p(-4, 0)), line(p(4, 0), p(6, 0))]);
  const tangent = trimGeometry(line(p(-6, 2), p(6, 2)), [full], p(-5, 2));
  assert.equal(tangent.length, 1);
  assert.throws(() => trimGeometry(line(p(-6, 2.01), p(6, 2.01)), [full], p(0, 2.01)));
});

test('open ellipse extends to nearest finite support contact and full ellipse refuses', () => {
  const extended = extendGeometry(quarter, [line(p(-2, 0), p(-2, 3))], 'end');
  assert.equal(extended.kind, 'ellipse');
  if (extended.kind !== 'ellipse') throw Error('Expected ellipse');
  near(extended.sweepParameter, 2 * Math.PI / 3);
  near(ellipsePointAt(extended, 1).x, -2);
  assert.throws(() => extendGeometry(full, [line(p(-2, 0), p(-2, 3))], 'end'));
  assert.throws(() => extendGeometry(quarter, [line(p(-2, 3), p(-2, 4))], 'end'));
});

test('public ellipse Trim preserves source identity and supports native Undo and redo', () => {
  const history = new History();
  history.execute([
    { type: 'add', entity: { ...quarter, id: 'target', layerId: '0' } },
    { type: 'add', entity: { ...line(p(2, 0), p(2, 3)), id: 'first', layerId: '0' } },
    { type: 'add', entity: { ...line(p(2 * Math.sqrt(3), 0), p(2 * Math.sqrt(3), 3)), id: 'second', layerId: '0' } },
  ]);
  const before = history.document;
  history.execute({ type: 'trim', targetId: 'target', boundaryIds: ['first', 'second'], pick: p(4 * Math.SQRT1_2, 2 * Math.SQRT1_2), splitId: 'split' });
  const edited = history.document;
  assert.equal(edited.entities.find(entity => entity.id === 'target')?.kind, 'ellipse');
  assert.equal(edited.entities.find(entity => entity.id === 'split')?.kind, 'ellipse');
  assert.deepEqual(parseDocument(serializeDocument(edited)), edited);
  history.undo(); assert.deepEqual(history.document, before);
  history.redo(); assert.deepEqual(history.document, edited);
});

test('ellipse boundary trims wide line preserving the original width stations', () => {
  const history = new History();
  history.execute([
    { type: 'add', entity: { id: 'wide', layerId: '0', kind: 'polyline', closed: false, vertices: [
      { point: p(-5, 0), bulge: 0, width: { start: 2, end: 6 } },
      { point: p(5, 0), bulge: 0 },
    ] } },
    { type: 'add', entity: { ...full, id: 'boundary', layerId: '0' } },
  ]);
  history.execute({ type: 'trim', targetId: 'wide', boundaryIds: ['boundary'], pick: p(0, 0), splitId: 'split' });
  const left = history.document.entities.find(entity => entity.id === 'wide');
  const right = history.document.entities.find(entity => entity.id === 'split');
  assert.ok(left?.kind === 'polyline' && right?.kind === 'polyline');
  if (left?.kind !== 'polyline' || right?.kind !== 'polyline') throw Error('Expected polylines');
  near(left.vertices[1].point.x, -4); near(right.vertices[0].point.x, 4);
  near(left.vertices[0].width!.start, 2); near(left.vertices[0].width!.end, 2.4);
  near(right.vertices[0].width!.start, 5.6); near(right.vertices[0].width!.end, 6);
});

test('rotated eccentric ellipse retains its support under an analytic finite cut', () => {
  const rotated = { ...quarter, center: p(10, -5), majorAxis: p(0, 4), ratio: .25 };
  // x = 10 - sin(t); x = 9.5 intersects t = pi/6.
  const pieces = trimGeometry(rotated, [line(p(9.5, -5), p(9.5, 0))], p(9.2, -2));
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0].kind, 'ellipse');
  if (pieces[0].kind !== 'ellipse') throw Error('Expected ellipse');
  assert.deepEqual(pieces[0].center, rotated.center);
  assert.deepEqual(pieces[0].majorAxis, rotated.majorAxis);
  assert.equal(pieces[0].ratio, .25);
  near(pieces[0].startParameter, 0); near(pieces[0].sweepParameter, Math.PI / 6);
});

test('locked ellipse target refusal preserves redo and source identity', () => {
  const history = new History();
  history.execute([
    { type: 'add', entity: { ...quarter, id: 'target', layerId: '0' } },
    { type: 'add', entity: { ...line(p(2, 0), p(2, 3)), id: 'boundary', layerId: '0' } },
  ]);
  history.execute({ type: 'put-layer', layer: { id:'0', name:'0', color:'#b5d9e8', visible:true, locked:true } });
  history.execute({ type:'rename', name:'Temporary' }); history.undo();
  const before=history.document, revision=history.revision;
  assert.throws(() => history.execute({ type:'trim', targetId:'target', boundaryIds:['boundary'], pick:p(3,1), splitId:'unused' }), /lock/i);
  assert.equal(history.document,before); assert.equal(history.revision,revision); assert.equal(history.canRedo,true);
});

test('distinct ellipse supports retain the correct full-ellipse complement', () => {
  const boundary = { ...full, center: p(4, 0) };
  const pieces = trimGeometry(full, [boundary], p(4, 0));
  assert.equal(pieces.length, 1); assert.equal(pieces[0].kind, 'ellipse');
  if (pieces[0].kind !== 'ellipse') throw Error('Expected ellipse');
  near(pieces[0].startParameter, Math.PI / 3);
  near(pieces[0].sweepParameter, 4 * Math.PI / 3);
});

test('wrapped trimmed ellipse mirrors its retained endpoints and survives DXF roundtrip', async () => {
  const { writeDxf, readDxf } = await import('./dxf.ts');
  const boundary = { ...full, center: p(4, 0) };
  const [piece] = trimGeometry(full, [boundary], p(4, 0));
  assert.equal(piece.kind, 'ellipse');
  if (piece.kind !== 'ellipse') throw Error('Expected ellipse');
  const history = new History(); history.execute({ type:'add', entity:{...piece,id:'e',layerId:'0'} });
  history.execute({type:'mirror',copies:[{id:'e',newId:'mirror'}],axisStart:p(0,-1),axisEnd:p(0,1)});
  const reflected = history.document.entities.find(entity=>entity.id==='mirror');
  assert.equal(reflected?.kind,'ellipse');
  if (reflected?.kind !== 'ellipse') throw Error('Expected ellipse');
  const start=ellipsePointAt(piece,0), end=ellipsePointAt(piece,1);
  near(ellipsePointAt(reflected,0).x,-end.x); near(ellipsePointAt(reflected,0).y,end.y);
  near(ellipsePointAt(reflected,1).x,-start.x); near(ellipsePointAt(reflected,1).y,start.y);
  const imported = readDxf(writeDxf(history.document).source);
  const importedEllipses = imported.document.entities.filter(entity=>entity.kind==='ellipse');
  assert.equal(importedEllipses.length,2);
  for (let i=0;i<2;i++) {
    const source = i===0 ? piece : reflected, target=importedEllipses[i];
    if(target.kind!=='ellipse') throw Error('Expected ellipse');
    near(ellipsePointAt(target,0).x,ellipsePointAt(source,0).x);
    near(ellipsePointAt(target,0).y,ellipsePointAt(source,0).y);
    near(ellipsePointAt(target,1).x,ellipsePointAt(source,1).x);
    near(ellipsePointAt(target,1).y,ellipsePointAt(source,1).y);
  }
});
