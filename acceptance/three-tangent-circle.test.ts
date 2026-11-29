import { test } from 'node:test';
import assert from 'node:assert/strict';
import { threeTangentCircle } from '../src/three-tangent-circle.ts';

const p = (x:number,y:number) => ({x,y});
const line = (start:{x:number;y:number},end:{x:number;y:number}) => ({kind:'line' as const,start,end});
const circle = (center:{x:number;y:number},radius:number) => ({kind:'circle' as const,center,radius});
const operand = (source:any,pick:{x:number;y:number}) => ({source,pick});
const near = (a:number,b:number,tolerance=1e-8) => assert.ok(Math.abs(a-b)<=tolerance,`${a} != ${b}`);
const checkPoint = (a:{x:number;y:number},b:{x:number;y:number},tolerance=1e-8) => {near(a.x,b.x,tolerance);near(a.y,b.y,tolerance);};
const permutations = [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
const horizontal = line(p(-10,0),p(10,0)), vertical = line(p(0,-10),p(0,10));

function verifyAll(inputs:any[],expected:{center:{x:number;y:number};radius:number},contacts:{x:number;y:number}[]) {
  for (const order of permutations) {
    const selected = order.map(i=>inputs[i]);
    const result = threeTangentCircle(selected[0],selected[1],selected[2]);
    checkPoint(result.circle.center,expected.center); near(result.circle.radius,expected.radius);
    order.forEach((original,i)=>checkPoint(result.contacts[i],contacts[original]));
  }
}

test('three lines construct the 3-4-5 incircle under all source permutations and endpoint reversals', () => {
  const diagonal = line(p(0,3),p(4,0));
  const contacts = [p(0,1),p(1,0),p(1.6,1.8)];
  const variants = [vertical,horizontal,diagonal];
  verifyAll(variants.map((source,i)=>operand(source,contacts[i])),{center:p(1,1),radius:1},contacts);
  verifyAll(variants.map((source,i)=>operand(line(source.end,source.start),contacts[i])),{center:p(1,1),radius:1},contacts);
});

test('two lines and a circle retain distinct analytic contact identities in every order', () => {
  const contacts = [p(0,2),p(2,0),p(2,4)];
  verifyAll([operand(vertical,contacts[0]),operand(horizontal,contacts[1]),operand(circle(p(2,5),1),contacts[2])],{center:p(2,2),radius:2},contacts);
});

test('one line and two circles select external contacts in every order', () => {
  const contacts = [p(0,0),p(-2,2),p(2,2)];
  verifyAll([operand(horizontal,contacts[0]),operand(circle(p(-3,2),1),contacts[1]),operand(circle(p(3,2),1),contacts[2])],{center:p(0,2),radius:2},contacts);
});

test('three circles choose nearest external candidate over enclosing internal candidate', () => {
  const contacts = [p(2,0),p(-2,0),p(0,2)];
  verifyAll([operand(circle(p(3,0),1),contacts[0]),operand(circle(p(-3,0),1),contacts[1]),operand(circle(p(0,3),1),contacts[2])],{center:p(0,0),radius:2},contacts);
});

test('two parallel lines and a transverse line select a discrete sign using picks', () => {
  const contacts = [p(2,0),p(2,4),p(0,2)];
  verifyAll([operand(horizontal,contacts[0]),operand(line(p(-10,4),p(10,4)),contacts[1]),operand(vertical,contacts[2])],{center:p(2,2),radius:2},contacts);
});

test('three distinct parallel supports and three concurrent supports have no positive solution', () => {
  assert.throws(()=>threeTangentCircle(operand(horizontal,p(1,0)),operand(line(p(-10,2),p(10,2)),p(1,2)),operand(line(p(-10,4),p(10,4)),p(1,4))),/no|solution|cannot|family/i);
  assert.throws(()=>threeTangentCircle(operand(horizontal,p(1,0)),operand(vertical,p(0,1)),operand(line(p(-10,-10),p(10,10)),p(1,1))),/no|solution|cannot|family/i);
});

test('symmetric distinct winners are reported as ambiguous rather than ordered by branch', () => {
  const parallel = line(p(-10,4),p(10,4));
  const picks = [operand(horizontal,p(0,0)),operand(parallel,p(0,4)),operand(vertical,p(0,2))];
  for (const order of permutations) assert.throws(()=>threeTangentCircle(picks[order[0]],picks[order[1]],picks[order[2]]),/ambig|equal|tie|multiple/i);
});

test('shared-contact positive-dimensional family is reported, not replaced by an arbitrary circle', () => {
  const inputs = [operand(horizontal,p(0,0)),operand(circle(p(0,1),1),p(0,0)),operand(circle(p(0,2),2),p(0,0))];
  for (const order of permutations) assert.throws(()=>threeTangentCircle(inputs[order[0]],inputs[order[1]],inputs[order[2]]),/family|continu|ambig|infinite|non.?isolat/i);
});

test('duplicate supports do not invent a positive isolated result', () => {
  assert.throws(()=>threeTangentCircle(operand(horizontal,p(1,0)),operand(line(p(10,0),p(-10,0)),p(-1,0)),operand(vertical,p(0,1))),/duplicate|coincident|same|redundant|family/i);
});

test('three circles can choose the enclosing internal branch using different contact picks', () => {
  const contacts = [p(4,0),p(-4,0),p(0,4)];
  verifyAll([operand(circle(p(3,0),1),contacts[0]),operand(circle(p(-3,0),1),contacts[1]),operand(circle(p(0,3),1),contacts[2])],{center:p(0,0),radius:4},contacts);
});

test('well-conditioned three-line result survives translation and power-of-two scaling', () => {
  for (const [origin,scale] of [[p(1e9,-1e9),100],[p(0,0),2**-100],[p(0,0),2**100]] as const) {
    const at=(x:number,y:number)=>p(origin.x+x*scale,origin.y+y*scale);
    const inputs=[operand(line(at(0,-10),at(0,10)),at(0,1)),operand(line(at(-10,0),at(10,0)),at(1,0)),operand(line(at(0,3),at(4,0)),at(1.6,1.8))];
    const result=threeTangentCircle(inputs[0],inputs[1],inputs[2]);
    const tolerance=scale*1e-8;
    checkPoint(result.circle.center,at(1,1),tolerance);near(result.circle.radius,scale,tolerance);
    inputs.forEach((input,i)=>checkPoint(result.contacts[i],input.pick,tolerance));
  }
});

test('constructed result uses ordinary History transactions and native persistence', async () => {
  const { History,parseDocument,serializeDocument } = await import('../src/cad.ts');
  const contacts=[p(0,1),p(1,0),p(1.6,1.8)];
  const result=threeTangentCircle(operand(vertical,contacts[0]),operand(horizontal,contacts[1]),operand(line(p(0,3),p(4,0)),contacts[2]));
  const h=new History();h.execute({type:'add',entity:{...result.circle,id:'result',layerId:'0'}});
  h.execute({type:'rename',name:'Changed'});h.undo();
  const before=h.document,revision=h.revision;
  assert.throws(()=>h.execute({type:'add',entity:{kind:'circle',id:'bad',layerId:'0',center:p(0,0),radius:0}}));
  assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
  assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
});

test('small source circles do not silently lose tangency when the solution is huge', () => {
  const inputs = (epsilon:number) => [-2,2,0].map((x,i)=>{
    const y=i===2?epsilon:0;
    return operand(circle(p(x,y),1),p(x,y-1));
  });
  const ordinary=inputs(.01), result=threeTangentCircle(ordinary[0],ordinary[1],ordinary[2]);
  for (let i=0;i<3;i++) {
    near(Math.hypot(result.contacts[i].x-ordinary[i].source.center.x,result.contacts[i].y-ordinary[i].source.center.y),1,1e-8);
    near(Math.hypot(result.contacts[i].x-result.circle.center.x,result.contacts[i].y-result.circle.center.y),result.circle.radius,1e-8);
  }
  const unrepresentable=inputs(1e-16);
  assert.throws(()=>threeTangentCircle(unrepresentable[0],unrepresentable[1],unrepresentable[2]),/precision|represent|nearer/i);
});
