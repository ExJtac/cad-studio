import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { tangentCircle } from '../src/tangent-circle.ts';

const p = (x: number, y: number) => ({ x, y });
const line = (a: {x:number;y:number}, b: {x:number;y:number}) => ({ kind: 'line' as const, start: a, end: b });
const circle = (center: {x:number;y:number}, radius: number) => ({ kind: 'circle' as const, center, radius });
const near = (actual: number, expected: number, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const point = (actual: {x:number;y:number}, expected: {x:number;y:number}, tolerance = 1e-8) => { near(actual.x, expected.x, tolerance); near(actual.y, expected.y, tolerance); };
const input = (source: any, pick: {x:number;y:number}) => ({ source, pick });

test('perpendicular supports select nearest contacts independent of source order and line orientation', () => {
  const horizontal = line(p(-10,0), p(10,0)), vertical = line(p(0,-10), p(0,10));
  const first = input(horizontal, p(2,0)), second = input(vertical, p(0,2));
  for (const [a,b] of [[first,second],[second,first], [input(line(p(10,0),p(-10,0)),p(2,0)),second]]) {
    const result = tangentCircle(a, b, 2);
    point(result.circle.center, p(2,2)); near(result.circle.radius,2);
    point(result.contacts[0], a.source.kind === 'line' && a.source.start.y === a.source.end.y ? p(2,0) : p(0,2));
    point(result.contacts[1], b.source.kind === 'line' && b.source.start.y === b.source.end.y ? p(2,0) : p(0,2));
    assert.equal(result.locus, 'isolated');
  }
});

test('parallel line continuum minimizes sum of squared pick distances', () => {
  const a = input(line(p(-1,0), p(1,0)), p(2,0));
  const b = input(line(p(-1,4), p(1,4)), p(8,4));
  for (const [first,second] of [[a,b],[b,a]]) {
    const result = tangentCircle(first,second,2);
    point(result.circle.center,p(5,2)); near(result.circle.radius,2);
    point(result.contacts[0], first === a ? p(5,0) : p(5,4));
    point(result.contacts[1], second === b ? p(5,4) : p(5,0));
    assert.equal(result.locus,'parallel');
    near(result.contacts.reduce((sum,q,i) => sum + (q.x - [first,second][i].pick.x) ** 2 + (q.y - [first,second][i].pick.y) ** 2,0), 18);
  }
});

test('line-circle repeated root and circle-circle external contacts are geometric', () => {
  const a = input(line(p(-10,0),p(10,0)),p(0,0));
  const b = input(circle(p(0,5),1),p(0,4));
  const tangent = tangentCircle(a,b,2);
  point(tangent.circle.center,p(0,2)); point(tangent.contacts[0],p(0,0)); point(tangent.contacts[1],p(0,4));
  const left = input(circle(p(-3,0),1),p(-2.4,.8));
  const right = input(circle(p(3,0),1),p(2.4,.8));
  for (const [first,second] of [[left,right],[right,left]]) {
    const result = tangentCircle(first,second,4);
    point(result.circle.center,p(0,4));
    point(result.contacts[0],first.pick); point(result.contacts[1],second.pick);
    for (const [contact,source] of [[result.contacts[0],first.source],[result.contacts[1],second.source]] as const) {
      near(Math.hypot(contact.x-source.center.x,contact.y-source.center.y),source.radius);
      near(Math.hypot(contact.x-result.circle.center.x,contact.y-result.circle.center.y),4);
    }
  }
});

test('distinct concentric source circles select a unique least-squares continuum direction or report a true tie', () => {
  const a = input(circle(p(0,0),1),p(-1,0)), b = input(circle(p(0,0),3),p(3,0));
  for (const [first,second] of [[a,b],[b,a]]) {
    const result = tangentCircle(first,second,2);
    point(result.circle.center,p(1,0));
    point(result.contacts[0],first.pick); point(result.contacts[1],second.pick);
    assert.equal(result.locus,'concentric');
  }
  assert.throws(() => tangentCircle(input(a.source,p(0,0)),input(b.source,p(0,0)),2),/ambig|tie|multiple|equally/i);
});

test('ties, duplicate sources, invalid radii and impossible constraints refuse explicitly', () => {
  const x = line(p(-10,0),p(10,0)), y = line(p(0,-10),p(0,10));
  assert.throws(() => tangentCircle(input(x,p(0,0)),input(y,p(0,0)),2),/ambig|tie|multiple|equally/i);
  assert.throws(() => tangentCircle(input(x,p(0,0)),input(x,p(1,0)),2),/coincident|duplicate|same|redundant/i);
  assert.throws(() => tangentCircle(input(x,p(0,0)),input(line(p(0,5),p(10,5)),p(0,5)),2),/no|cannot|solution/i);
  for (const radius of [0,-1,Infinity,NaN]) assert.throws(() => tangentCircle(input(x,p(0,0)),input(y,p(0,0)),radius));
});

test('accepted circle persists and invalid History add preserves document and redo', () => {
  const result = tangentCircle(input(line(p(-10,0),p(10,0)),p(2,0)),input(line(p(0,-10),p(0,10)),p(0,2)),2);
  const h = new History();
  h.execute({ type:'add',entity:{...result.circle,id:'ttr',layerId:'0'} });
  h.execute({ type:'rename',name:'Changed' }); h.undo();
  const before = h.document, revision = h.revision;
  assert.throws(() => h.execute({ type:'add',entity:{kind:'circle',center:p(0,0),radius:0,id:'bad',layerId:'0'} }));
  assert.equal(h.document,before); assert.equal(h.revision,revision); assert.equal(h.canRedo,true);
  assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
});

test('circle-circle mixed external/internal tangency selects the independently derived branch', () => {
  const root = Math.sqrt(56);
  const a = input(circle(p(-3,0),1), p(-32/15, root/15));
  const b = input(circle(p(3,0),1), p(32/9, -root/9));
  for (const [first,second] of [[a,b],[b,a]]) {
    const result = tangentCircle(first,second,4);
    point(result.circle.center,p(4/3,root/3));
    point(result.contacts[0],first.pick); point(result.contacts[1],second.pick);
  }
});

test('translated and scaled perpendicular supports preserve center and contacts', () => {
  for (const [origin, scale] of [[p(1e9,-1e9),100], [p(0,0),2**-200], [p(0,0),2**200]] as const) {
    const at = (x: number,y: number) => p(origin.x+x*scale,origin.y+y*scale);
    const first = input(line(at(-10,0),at(10,0)),at(2,0));
    const second = input(line(at(0,-10),at(0,10)),at(0,2));
    const result = tangentCircle(first,second,2*scale);
    const tolerance = scale * 1e-8;
    point(result.circle.center,at(2,2),tolerance); near(result.circle.radius,2*scale,tolerance);
    point(result.contacts[0],at(2,0),tolerance); point(result.contacts[1],at(0,2),tolerance);
  }
});

test('supporting lines are intentionally infinite even beyond finite source strokes', () => {
  const first = input(line(p(-1,0),p(1,0)),p(18,0));
  const second = input(line(p(20,-1),p(20,1)),p(20,2));
  const result = tangentCircle(first,second,2);
  point(result.circle.center,p(18,2));
  point(result.contacts[0],p(18,0)); point(result.contacts[1],p(20,2));
});

test('small source circles must not be crossed by an unrepresentable huge tangent circle', () => {
  const a = input(circle(p(0,0),1),p(0,1));
  const b = input(circle(p(4,0),1),p(4,1));
  const control = tangentCircle(a,b,1024);
  for (const [i,operand] of [a,b].entries()) {
    near(Math.hypot(control.contacts[i].x-operand.source.center.x,control.contacts[i].y-operand.source.center.y),1,1e-8);
    near(Math.hypot(control.contacts[i].x-control.circle.center.x,control.contacts[i].y-control.circle.center.y),1024,1e-8);
  }
  assert.throws(()=>tangentCircle(a,b,1e16),/precision|represent|nearer/i);
});
