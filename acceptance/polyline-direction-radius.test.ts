import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PolylineDraft,polylineArcByDirection,polylineArcByRadius} from '../src/polyline-draft.ts';
import {polylineArcPoint} from '../src/polyline.ts';
import {continuationFrame,tangentLineFromVector} from '../src/path-continuation.ts';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';
const p=(x:number,y:number)=>({x,y});
const near=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
const point=(a:{x:number;y:number},b:{x:number;y:number},t=1e-8)=>{near(a.x,b.x,t);near(a.y,b.y,t);};
const radius=(segment:any)=>Math.hypot(segment.end.x-segment.start.x,segment.end.y-segment.start.y)*(1+segment.bulge**2)/(4*Math.abs(segment.bulge));

test('explicit first-segment direction selects CW/CCW minor and major bulges',()=>{
 for(const [direction,expected] of [[p(1,1),-(Math.SQRT2-1)],[p(1,-1),Math.SQRT2-1],[p(-1,-1),1+Math.SQRT2],[p(-1,1),-(1+Math.SQRT2)]] as const){
  const segment=polylineArcByDirection(p(0,0),direction,p(6,0));near(segment.bulge,expected);near(radius(segment),3*Math.SQRT2);point(segment.start,p(0,0));point(segment.end,p(6,0));
 }
 const reversed=polylineArcByDirection(p(6,0),p(5,1),p(0,0));near(reversed.bulge,Math.SQRT2-1);
 assert.throws(()=>polylineArcByDirection(p(0,0),p(0,0),p(6,0)));
 assert.throws(()=>polylineArcByDirection(p(0,0),p(1,0),p(6,0)));
});

test('signed radius selects branch while explicit clockwise controls traversal',()=>{
 for(const [r,cw,b] of [[5,false,1/3],[-5,false,3],[5,true,-1/3],[-5,true,-3]] as const){
  const segment=polylineArcByRadius(p(0,0),p(6,0),r,cw);near(segment.bulge,b);near(radius(segment),5);
  const midpoint=polylineArcPoint(segment,.5);
  assert.equal(Math.sign(midpoint.y),-Math.sign(b));
 }
 for(const [r,cw,b] of [[3,false,1],[-3,false,1],[3,true,-1],[-3,true,-1]] as const)near(polylineArcByRadius(p(0,0),p(6,0),r,cw).bulge,b);
 for(const r of [0,Infinity,NaN])assert.throws(()=>polylineArcByRadius(p(0,0),p(6,0),r,false));
});

test('exact endpoint diameter feasibility uses original binary64 facts',()=>{
 const down=(v:number)=>{const b=new DataView(new ArrayBuffer(8));b.setFloat64(0,v);b.setBigUint64(0,b.getBigUint64(0)-1n);return b.getFloat64(0);};
 assert.throws(()=>polylineArcByRadius(p(0,0),p(6,0),down(3)),/radius|diameter|chord|fit|solution/i);
 assert.throws(()=>polylineArcByRadius(p(0,0),p(2,2),down(Math.SQRT2)),/radius|diameter|chord|fit|solution/i);
 const adjacent=polylineArcByRadius(p(0,0),p(2,2),Math.SQRT2);near(radius(adjacent),Math.SQRT2);
});

test('tagged pending roles, preview, undo and invalid construction preserve accepted draft',()=>{
 const d=new PolylineDraft(p(0,0));d.pickPending('direction',p(1,1));assert.deepEqual(d.pendingPick,{kind:'direction',point:p(1,1)});
 const before=d.vertices;const preview=d.preview({kind:'direction',directionPoint:p(1,1),end:p(6,0)});assert.deepEqual(d.vertices,before);assert.ok(preview.vertices[0].bulge<0);
 assert.throws(()=>d.append({kind:'direction',directionPoint:p(1,0),end:p(6,0)}));assert.deepEqual(d.vertices,before);assert.deepEqual(d.pendingPick,{kind:'direction',point:p(1,1)});
 d.append({kind:'direction',directionPoint:p(1,1),end:p(6,0)});assert.equal(d.pendingPick,undefined);d.pickPending('through',p(7,1));
 assert.deepEqual(d.pendingPick,{kind:'through',point:p(7,1)});d.undo();assert.equal(d.pendingPick,undefined);assert.deepEqual(d.endpoint,p(0,0));assert.equal(d.vertices[0].bulge,0);
});

test('newly authored open curved polyline has usable directed terminal continuation and native History rollback',()=>{
 const d=new PolylineDraft(p(0,0));d.append({kind:'radius',radius:3,clockwise:false,end:p(6,0)});const shape=d.finish('open');
 const f=continuationFrame(shape);point(f.point,p(6,0));point(tangentLineFromVector(f.point,f.tangent,4).end,p(6,4));
 const h=new History();h.execute({type:'add',entity:{...shape,id:'p',layerId:'0'}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
 assert.throws(()=>h.execute({type:'edit-geometry',id:'p',geometry:{kind:'polyline',closed:false,vertices:[]}}));assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
 assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
});

test('well-resolved translated and reflected radius constructions retain actual radius',()=>{
 for(const [origin,scale,sign] of [[p(0,0),1,1],[p(1e9,-1e9),100,1],[p(0,0),1,-1]] as const){
  const a=p(origin.x,origin.y),b=p(origin.x+6*scale,origin.y),segment=polylineArcByRadius(a,b,5*scale,sign<0);
  near(radius(segment),5*scale,1e-5*scale);near(segment.bulge,sign/3);point(segment.start,a);point(segment.end,b);
 }
});

test('shallow radius and near-cardinal direction preserve chord-relative midpoint',()=>{
 const byRadius=polylineArcByRadius(p(0,0),p(10,0),250000000,false);
 near(byRadius.bulge,1e-8,1e-16);const middle=polylineArcPoint(byRadius,.5);near(middle.x,5,1e-9);near(middle.y,-5e-8,1e-15);
 const byDirection=polylineArcByDirection(p(0,0),p(1,1e-8),p(10,0));
 near(byDirection.bulge,-5e-9,1e-16);const directedMid=polylineArcPoint(byDirection,.5);near(directedMid.x,5,1e-9);near(directedMid.y,2.5e-8,1e-15);
});
