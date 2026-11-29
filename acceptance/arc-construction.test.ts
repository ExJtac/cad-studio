import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, parseDocument, serializeDocument } from '../src/cad.ts';
import { arcConstruction } from '../src/arc-construction.ts';

const p=(x:number,y:number)=>({x,y});
const near=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
const point=(a:{x:number;y:number},b:{x:number;y:number},t=1e-8)=>{near(a.x,b.x,t);near(a.y,b.y,t);};
const radians=(x:number)=>x*Math.PI/180;
function canonicalEnds(arc:any){return [p(arc.center.x+arc.radius*Math.cos(radians(arc.startAngle)),arc.center.y+arc.radius*Math.sin(radians(arc.startAngle))),p(arc.center.x+arc.radius*Math.cos(radians(arc.startAngle+arc.sweepAngle)),arc.center.y+arc.radius*Math.sin(radians(arc.startAngle+arc.sweepAngle)))];}
function verify(definition:any,logicalStart:any,logicalEnd:any,startAngle:number,sweep:number,signed:number){
 const result=arcConstruction(definition);point(result.logicalStart,logicalStart);point(result.logicalEnd,logicalEnd);near(result.arc.startAngle,startAngle);near(result.arc.sweepAngle,sweep);near(result.signedSweep,signed);
 const [first,last]=canonicalEnds(result.arc);point(first,signed>0?logicalStart:logicalEnd);point(last,signed>0?logicalEnd:logicalStart);return result;
}

test('signed angle preserves logical direction while native canonical endpoints reverse for clockwise',()=>{
 for(const [angle,end,start,sweep] of [[90,p(0,10),0,90],[-90,p(0,-10),270,90],[270,p(0,-10),0,270],[-270,p(0,10),90,270]] as const)
  verify({kind:'angle',center:p(0,0),start:p(10,0),angle},p(10,0),end,start,sweep,angle);
 for(const angle of [0,360,-360,720,Infinity])assert.throws(()=>arcConstruction({kind:'angle',center:p(0,0),start:p(10,0),angle}));
});

test('signed chord selects CCW minor or major, not clockwise',()=>{
 const chord=10*Math.SQRT2;
 verify({kind:'chord',center:p(0,0),start:p(10,0),chord},p(10,0),p(0,10),0,90,90);
 verify({kind:'chord',center:p(0,0),start:p(10,0),chord:-chord},p(10,0),p(0,-10),0,270,270);
 for(const length of [20,-20]) verify({kind:'chord',center:p(0,0),start:p(10,0),chord:length},p(10,0),p(-10,0),0,180,180);
 for(const length of [0,20.000000000000004,-20.000000000000004,Infinity])assert.throws(()=>arcConstruction({kind:'chord',center:p(0,0),start:p(10,0),chord:length}));
});

test('center endpoint ray is projected to start radius and supports both directions',()=>{
 verify({kind:'center',center:p(0,0),start:p(10,0),endDirection:p(0,5)},p(10,0),p(0,10),0,90,90);
 verify({kind:'center',center:p(0,0),start:p(10,0),endDirection:p(0,5),clockwise:true},p(10,0),p(0,10),90,270,-270);
 for(const direction of [p(0,0),p(20,0)])assert.throws(()=>arcConstruction({kind:'center',center:p(0,0),start:p(10,0),endDirection:direction}));
 assert.throws(()=>arcConstruction({kind:'center',center:p(0,0),start:p(0,0),endDirection:p(1,0)}));
});

test('three points choose throughpoint branch under all permutations',()=>{
 const points=[p(10,0),p(0,10),p(-10,0)];
 for(const [i,j,k] of [[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]]){
  const r=arcConstruction({kind:'3p',start:points[i],through:points[j],end:points[k]});
  point(r.logicalStart,points[i]);point(r.logicalEnd,points[k]);point(r.arc.center,p(0,0));near(r.arc.radius,10);
  const start=Math.atan2(points[j].y,points[j].x)*180/Math.PI;
  const relative=((start-r.arc.startAngle)%360+360)%360;
  assert.ok(relative>1e-8&&relative<r.arc.sweepAngle-1e-8,`throughpoint outside ${JSON.stringify(r.arc)}`);
  const [a,b]=canonicalEnds(r.arc);point(a,r.signedSweep>0?points[i]:points[k]);point(b,r.signedSweep>0?points[k]:points[i]);
 }
 verify({kind:'3p',start:p(10,0),through:p(0,-10),end:p(-10,0)},p(10,0),p(-10,0),180,180,-180);
 verify({kind:'3p',start:p(10,0),through:p(-10,0),end:p(0,10)},p(10,0),p(0,10),90,270,-270);
 assert.throws(()=>arcConstruction({kind:'3p',start:p(0,0),through:p(0,0),end:p(1,0)}));
 assert.throws(()=>arcConstruction({kind:'3p',start:p(0,0),through:p(1,0),end:p(2,0)}));
});

test('chord feasibility compares original radial facts, not rounded derived radius',()=>{
 const up=2*Math.SQRT2;
 const view=new DataView(new ArrayBuffer(8));view.setFloat64(0,up);view.setBigUint64(0,view.getBigUint64(0)-1n);const down=view.getFloat64(0);
 assert.throws(()=>arcConstruction({kind:'chord',center:p(0,0),start:p(1,1),chord:up}),/chord|diameter|fit|large|solution/i);
 const r=arcConstruction({kind:'chord',center:p(0,0),start:p(1,1),chord:down});
 near(Math.hypot(r.logicalEnd.x-r.logicalStart.x,r.logicalEnd.y-r.logicalStart.y),down,1e-8);
});

test('constructed arcs use public History edit/transform and roundtrip with atomic invalid add',()=>{
 const arc=arcConstruction({kind:'angle',center:p(0,0),start:p(10,0),angle:-90}).arc;
 const h=new History();h.execute({type:'add',entity:{...arc,id:'a',layerId:'0'}});h.execute({type:'rename',name:'Changed'});h.undo();
 const before=h.document,revision=h.revision;
 assert.throws(()=>h.execute({type:'add',entity:{kind:'arc',id:'bad',layerId:'0',center:p(0,0),radius:10,startAngle:0,sweepAngle:0}}));
 assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
 h.execute({type:'scale',ids:['a'],base:p(0,0),factor:2});const next=h.document.entities[0];assert.ok(next.kind==='arc');near(next.radius,20);near(next.sweepAngle,90);
 assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
});

test('small and near-full native arcs retain local gap and curvature or explicitly refuse',()=>{
 const small=arcConstruction({kind:'angle',center:p(0,0),start:p(10,0),angle:.01});
 const [a,b]=canonicalEnds(small.arc),half=radians(.005),mid=p(10*Math.cos(half),10*Math.sin(half));
 const midpoint=p((a.x+b.x)/2,(a.y+b.y)/2);
 const actual=Math.hypot(mid.x-midpoint.x,mid.y-midpoint.y),expected=20*Math.sin(radians(.01)/4)**2;
 near(actual/expected,1,1e-7);
 const full=arcConstruction({kind:'angle',center:p(0,0),start:p(10,0),angle:359.9999});
 near(full.arc.sweepAngle,359.9999);near(Math.hypot(full.logicalEnd.x-10,full.logicalEnd.y),20*Math.sin(radians(.0001)/2),1e-9);
 assert.throws(()=>arcConstruction({kind:'angle',center:p(0,0),start:p(10,0),angle:.0001}),/precision|represent|nearer/i);
});

test('well-resolved translated and scaled 3P geometry preserves endpoint facts',()=>{
 const at=(x:number,y:number)=>p(1e9+100*x,-1e9+100*y);
 const r=arcConstruction({kind:'3p',start:at(10,0),through:at(0,-10),end:at(-10,0)});
 point(r.arc.center,at(0,0),1e-6);near(r.arc.radius,1000,1e-6);
 point(r.logicalStart,at(10,0),1e-6);point(r.logicalEnd,at(-10,0),1e-6);near(r.signedSweep,-180);
});

test('strictly fitting chord may realize an indistinguishable native semicircle without false no-solution',()=>{
 const r=arcConstruction({kind:'chord',center:p(0,0),start:p(-5,-(2**-51)),chord:10});
 near(r.arc.sweepAngle,180,1e-12);near(Math.hypot(r.logicalEnd.x-r.logicalStart.x,r.logicalEnd.y-r.logicalStart.y),10,1e-12);
});

test('constructed clockwise major arc remains editable and mirror preserves its physical locus',()=>{
 const original=arcConstruction({kind:'angle',center:p(0,0),start:p(10,0),angle:-270}).arc;
 const h=new History();h.execute({type:'add',entity:{...original,id:'a',layerId:'0'}});
 h.execute({type:'edit-geometry',id:'a',geometry:{...original,radius:12}});
 h.execute({type:'mirror',copies:[{id:'a',newId:'b'}],axisStart:p(0,-1),axisEnd:p(0,1)});
 const mirrored=h.document.entities.find(e=>e.id==='b');assert.ok(mirrored?.kind==='arc');
 near(mirrored.radius,12);near(mirrored.startAngle,180);near(mirrored.sweepAngle,270);
 h.undo();const edited=h.document.entities[0];assert.ok(edited.kind==='arc');near(edited.radius,12);
 assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
});
