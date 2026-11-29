import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PolylineDraft,polylineArcByCenterRay,polylineArcByCenterAngle,polylineArcByCenterChord} from '../src/polyline-draft.ts';
import {polylineArcPoint} from '../src/polyline.ts';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';
const p=(x:number,y:number)=>({x,y});
const near=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
const point=(a:{x:number;y:number},b:{x:number;y:number},t=1e-8)=>{near(a.x,b.x,t);near(a.y,b.y,t);};
function centerAndRadius(s:any){
 const dx=s.end.x-s.start.x,dy=s.end.y-s.start.y,b=s.bulge,k=(1-b*b)/(4*b);
 return {center:p((s.start.x+s.end.x)/2-dy*k,(s.start.y+s.end.y)/2+dx*k),radius:Math.hypot(dx,dy)*(1+b*b)/(4*Math.abs(b))};
}
function verify(segment:any,start:any,end:any,bulge:number,center=p(0,0),radius=10,tolerance=1e-8){
 point(segment.start,start,tolerance);point(segment.end,end,tolerance);near(segment.bulge,bulge,tolerance);
 const actual=centerAndRadius(segment);point(actual.center,center,tolerance);near(actual.radius,radius,tolerance);
}

test('off-circle ray derives actual endpoint and CW/CCW major branches from original start',()=>{
 const s=p(10,0),c=p(0,0),direction=p(0,5);
 const ccw=polylineArcByCenterRay(s,c,direction,false),cw=polylineArcByCenterRay(s,c,direction,true);
 verify(ccw,s,p(0,10),Math.SQRT2-1);verify(cw,s,p(0,10),-(1+Math.SQRT2));
 const midpoint=polylineArcPoint(ccw,.5);point(midpoint,p(5*Math.SQRT2,5*Math.SQRT2));
 assert.throws(()=>polylineArcByCenterRay(s,c,p(0,0)));
 assert.throws(()=>polylineArcByCenterRay(s,c,p(20,0)));
 assert.throws(()=>polylineArcByCenterRay(c,c,p(1,0)));
 for(const cw of [false,true])near(polylineArcByCenterRay(s,c,p(-5,0),cw).bulge,cw?-1:1);
});

test('signed center angles produce actual endpoint and directed native bulge',()=>{
 const s=p(10,0),c=p(0,0);
 for(const [angle,end] of [[90,p(0,10)],[-90,p(0,-10)],[270,p(0,-10)],[-270,p(0,10)],[180,p(-10,0)]] as const){
  const result=polylineArcByCenterAngle(s,c,angle);verify(result,s,end,Math.tan(angle*Math.PI/720));
 }
 for(const angle of [0,360,-360,Infinity])assert.throws(()=>polylineArcByCenterAngle(s,c,angle));
});

test('signed centered chord chooses minor/major independently of orientation',()=>{
 const s=p(10,0),c=p(0,0),chord=10*Math.SQRT2;
 for(const [value,cw,end,b] of [[chord,false,p(0,10),Math.SQRT2-1],[-chord,false,p(0,-10),1+Math.SQRT2],[chord,true,p(0,-10),-(Math.SQRT2-1)],[-chord,true,p(0,10),-(1+Math.SQRT2)]] as const){
  const result=polylineArcByCenterChord(s,c,value,cw);verify(result,s,end,b);near(Math.hypot(result.end.x-s.x,result.end.y-s.y),Math.abs(value));
 }
 for(const length of [20,-20])for(const cw of [false,true])verify(polylineArcByCenterChord(s,c,length,cw),s,p(-10,0),cw?-1:1);
 for(const value of [0,20.000000000000004,Infinity])assert.throws(()=>polylineArcByCenterChord(s,c,value),/chord|diameter|finite|zero|positive|length/i);
});

test('exact chord feasibility uses original radial facts, not rounded synthetic radius',()=>{
 const upper=2*Math.SQRT2,d=new DataView(new ArrayBuffer(8));d.setFloat64(0,upper);d.setBigUint64(0,d.getBigUint64(0)-1n);const lower=d.getFloat64(0);
 assert.throws(()=>polylineArcByCenterChord(p(1,1),p(0,0),upper),/chord|diameter|fit|large|solution/i);
 const segment=polylineArcByCenterChord(p(1,1),p(0,0),lower);near(Math.hypot(segment.end.x-1,segment.end.y-1),lower,1e-8);
});

test('tagged pending center is preserved on failure, cleared on mode change and leaves original vertex exact',()=>{
 const d=new PolylineDraft(p(10,0));d.pickPending('center',p(0,0));const start=d.endpoint,before=d.vertices;
 assert.deepEqual(d.pendingPick,{kind:'center',point:p(0,0)});
 assert.throws(()=>d.append({kind:'center',center:p(0,0),endDirection:p(20,0)}));assert.deepEqual(d.vertices,before);assert.deepEqual(d.pendingPick,{kind:'center',point:p(0,0)});
 d.append({kind:'center',center:p(0,0),endDirection:p(0,5)});assert.equal(d.vertices[0].point,start);assert.equal(d.pendingPick,undefined);point(d.endpoint,p(0,10));
 d.pickPending('center',p(0,0));d.clearIncomplete();assert.equal(d.pendingPick,undefined);point(d.endpoint,p(0,10));
 const shape=d.finish('open'),h=new History();h.execute({type:'add',entity:{...shape,id:'p',layerId:'0'}});assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);h.undo();assert.equal(h.document.entities.length,0);
});

test('well-resolved translated, rotated, and small centered curves preserve actual native center and radius',()=>{
 for(const [origin,scale] of [[p(0,0),1e-6],[p(1e9,-1e9),100]] as const){
  const start=p(origin.x+10*scale,origin.y),direction=p(origin.x,origin.y+5*scale);
  const segment=polylineArcByCenterRay(start,origin,direction,false);verify(segment,start,p(origin.x,origin.y+10*scale),Math.SQRT2-1,origin,10*scale,Math.max(scale*1e-7,1e-10));
 }
 const rotated=polylineArcByCenterAngle(p(0,10),p(0,0),-90);verify(rotated,p(0,10),p(10,0),-(Math.SQRT2-1));
});

test('shallow and near-full centered native curves retain actual curvature or explicitly refuse',()=>{
 for(const angle of [.01,359.9]){
  const segment=polylineArcByCenterAngle(p(10,0),p(0,0),angle);
  near(4*Math.atan(segment.bulge)*180/Math.PI,angle,1e-8);
  const actual=centerAndRadius(segment);point(actual.center,p(0,0),1e-5);near(actual.radius,10,1e-5);
 }
 for(const angle of [.0001,359.9999]){
  let segment:ReturnType<typeof polylineArcByCenterAngle>;
  try{segment=polylineArcByCenterAngle(p(10,0),p(0,0),angle);}
  catch(error){assert.match(String(error),/precision|represent|nearer/i);continue;}
  near(4*Math.atan(segment.bulge)*180/Math.PI,angle,1e-7);
  const actual=centerAndRadius(segment);point(actual.center,p(0,0),1e-5);near(actual.radius,10,1e-5);
 }
});
