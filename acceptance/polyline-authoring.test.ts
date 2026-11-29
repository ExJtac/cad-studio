import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PolylineDraft,polylineArcByAngle,polylineArcThroughPoints } from '../src/polyline-draft.ts';
import { continuationFrame,tangentLineFromVector } from '../src/path-continuation.ts';
import { History,parseDocument,serializeDocument } from '../src/cad.ts';
const p=(x:number,y:number)=>({x,y});
const near=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
const pt=(a:{x:number;y:number},b:{x:number;y:number},t=1e-8)=>{near(a.x,b.x,t);near(a.y,b.y,t);};

test('line to directed tangent arc to inherited tangent length preserves exact shared vertices',()=>{
 for(const sign of [1,-1]){
  const d=new PolylineDraft(p(0,0));d.append({kind:'line',end:p(10,0)});d.append({kind:'tangent',end:p(15,5*sign)});
  const arcEnd=d.endpoint;d.append({kind:'length',length:4});
  const shape=d.finish('open');assert.equal(shape.closed,false);assert.equal(shape.vertices.length,4);
  pt(shape.vertices[0].point,p(0,0));pt(shape.vertices[1].point,p(10,0));assert.equal(shape.vertices[2].point,arcEnd);
  near(shape.vertices[1].bulge,sign*(Math.SQRT2-1));pt(shape.vertices[2].point,p(15,5*sign));pt(shape.vertices[3].point,p(15,9*sign));assert.equal(shape.vertices[3].bulge,0);
 }
});

test('3P and signed angles preserve directed minor and major bulges',()=>{
 const upper=polylineArcThroughPoints(p(0,0),p(5,5),p(10,0));near(upper.bulge,-1);
 const lower=polylineArcThroughPoints(p(0,0),p(5,-5),p(10,0));near(lower.bulge,1);
 const major=polylineArcThroughPoints(p(10,0),p(-10,0),p(0,10));near(major.bulge,-(1+Math.SQRT2));
 for(const angle of [30,90,180,270,-30,-90,-180,-270]){
  const arc=polylineArcByAngle(p(0,0),p(10,0),angle);near(arc.bulge,Math.tan(angle*Math.PI/720));
 }
 for(const angle of [0,360,-360,Infinity])assert.throws(()=>polylineArcByAngle(p(0,0),p(10,0),angle));
 assert.throws(()=>polylineArcThroughPoints(p(0,0),p(2,0),p(4,0)));
});

test('preview and incomplete picks do not mutate accepted draft; Undo restores dormant terminal',()=>{
 const d=new PolylineDraft(p(0,0));d.append({kind:'line',end:p(10,0)});const before=d.vertices;
 const preview=d.preview({kind:'tangent',end:p(15,5)});assert.deepEqual(d.vertices,before);assert.equal(preview.vertices.length,3);
 d.pickPending('through',p(12,3));assert.deepEqual(d.pendingPick,{kind:'through',point:p(12,3)});d.clearIncomplete();assert.equal(d.pendingPick,undefined);assert.deepEqual(d.vertices,before);
 d.append({kind:'tangent',end:p(15,5)});d.pickPending('through',p(16,6));d.undo();
 assert.equal(d.pendingPick,undefined);assert.equal(d.vertices.length,2);assert.deepEqual(d.endpoint,p(10,0));assert.equal(d.vertices.at(-1)!.bulge,0);
 d.undo();assert.equal(d.vertices.length,1);assert.deepEqual(d.endpoint,p(0,0));d.undo();assert.equal(d.vertices.length,1);
});

test('tangent and duplicate-first closure retain two quarter-pair semicircle bulges',()=>{
 const tangent=new PolylineDraft(p(0,0));tangent.append({kind:'angle',angle:180,end:p(10,0)});
 const circle=tangent.finish('tangent');assert.equal(circle.closed,true);assert.equal(circle.vertices.length,2);
 near(circle.vertices[0].bulge,1);near(circle.vertices[1].bulge,1);pt(circle.vertices[0].point,p(0,0));pt(circle.vertices[1].point,p(10,0));
 const duplicate=new PolylineDraft(p(0,0));duplicate.append({kind:'angle',angle:180,end:p(10,0)});duplicate.append({kind:'angle',angle:180,end:p(0,0)});
 const closed=duplicate.finish('straight');assert.equal(closed.vertices.length,2);near(closed.vertices[0].bulge,1);near(closed.vertices[1].bulge,1);
 const line=new PolylineDraft(p(0,0));line.append({kind:'line',end:p(10,0)});assert.throws(()=>line.finish('straight'));
});

test('first tangent/length and invalid endpoints reject without modifying draft',()=>{
 const d=new PolylineDraft(p(0,0)),before=d.vertices;
 for(const segment of [{kind:'tangent',end:p(1,1)},{kind:'length',length:1},{kind:'line',end:p(0,0)}] as any[])assert.throws(()=>d.append(segment));
 assert.deepEqual(d.vertices,before);assert.throws(()=>d.finish('open'));
});

test('finished public-shaped open curved polyline continues from actual directed end and persists as one History entity',()=>{
 const d=new PolylineDraft(p(0,0));d.append({kind:'angle',angle:180,end:p(10,0)});const shape=d.finish('open');
 const frame=continuationFrame(shape);pt(frame.point,p(10,0));pt(tangentLineFromVector(frame.point,frame.tangent,4).end,p(10,4));
 const h=new History(),before=h.document;h.execute({type:'add',entity:{...shape,id:'poly',layerId:'0'}});assert.equal(h.document.entities.length,1);
 assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);h.undo();assert.equal(h.document,before);
});

test('a genuine near-cardinal tangent component is not silently rounded away',()=>{
 const d=new PolylineDraft(p(0,0));d.append({kind:'line',end:p(10,0)});d.append({kind:'tangent',end:p(15,5.000001)});
 d.append({kind:'length',length:4});const end=d.endpoint;
 assert.ok(end.x<15-1e-7,`nonzero tangent component lost: ${JSON.stringify(end)}`);
 near(end.y,9.000001,1e-6);
});
