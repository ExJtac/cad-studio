import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolvePoint } from '../src/command-input.ts';
import { arcConstruction } from '../src/arc-construction.ts';
import { History,parseDocument,serializeDocument } from '../src/cad.ts';

const p=(x:number,y:number)=>({x,y});
const near=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
const point=(a:{x:number;y:number},b:{x:number;y:number},t=1e-8)=>{near(a.x,b.x,t);near(a.y,b.y,t);};
const rad=(a:number)=>a*Math.PI/180;
function check(result:any,start:any,end:any,center:any,radius:number,signed:number){
 point(result.logicalStart,start);point(result.logicalEnd,end);point(result.arc.center,center);near(result.arc.radius,radius);near(result.signedSweep,signed);
 const a=result.arc, first=p(a.center.x+a.radius*Math.cos(rad(a.startAngle)),a.center.y+a.radius*Math.sin(rad(a.startAngle)));
 const last=p(a.center.x+a.radius*Math.cos(rad(a.startAngle+a.sweepAngle)),a.center.y+a.radius*Math.sin(rad(a.startAngle+a.sweepAngle)));
 point(first,signed>0?start:end);point(last,signed>0?end:start);
}

test('public polar input preserves tiny signed directions and exact cardinals',()=>{
 const positive=resolvePoint('1e20<1e-20'),negative=resolvePoint('1e20<-1e-20');
 near(positive.x,1e20,0);near(negative.x,1e20,0);near(positive.y,Math.PI/180,1e-15);near(negative.y,-Math.PI/180,1e-15);
 point(resolvePoint('10<90'),p(0,10));point(resolvePoint('10<-90'),p(0,-10));
 const diagonal=resolvePoint('10<45');near(diagonal.x,5*Math.SQRT2);near(diagonal.y,5*Math.SQRT2);
});

test('signed radius selects requested minor/major and traversal center',()=>{
 const alpha=2*Math.asin(3/5)*180/Math.PI,major=360-alpha;
 for(const [radius,clockwise,center,signed] of [[5,false,p(3,4),alpha],[-5,false,p(3,-4),major],[5,true,p(3,-4),-alpha],[-5,true,p(3,4),-major]] as const){
  const result=arcConstruction({kind:'radius',start:p(0,0),end:p(6,0),radius,clockwise});check(result,p(0,0),p(6,0),center,5,signed);
 }
});

test('signed endpoint included angle chooses correct side and physical locus',()=>{
 for(const [angle,center] of [[90,p(3,3)],[-90,p(3,-3)],[270,p(3,-3)],[-270,p(3,3)]] as const){
  check(arcConstruction({kind:'end-angle',start:p(0,0),end:p(6,0),angle}),p(0,0),p(6,0),center,3*Math.SQRT2,angle);
 }
 for(const angle of [180,-180]){const r=arcConstruction({kind:'end-angle',start:p(0,0),end:p(6,0),angle});point(r.arc.center,p(3,0));near(r.arc.radius,3);near(r.signedSweep,angle);}
 for(const angle of [0,360,-360,Infinity])assert.throws(()=>arcConstruction({kind:'end-angle',start:p(0,0),end:p(6,0),angle}));
});

test('directed initial tangent and reversed endpoint traversal preserve actual locus',()=>{
 const start=p(0,0),end=p(6,0);
 for(const [direction,center,signed] of [[45,p(3,-3),-90],[-45,p(3,3),90],[90,p(3,0),-180],[270,p(3,0),180]] as const){
  check(arcConstruction({kind:'tangent',start,end,direction}),start,end,center,Math.hypot(center.x,center.y),signed);
 }
 const reverse=arcConstruction({kind:'tangent',start:end,end:start,direction:135});
 check(reverse,end,start,p(3,-3),3*Math.SQRT2,90);
 for(const direction of [0,180])assert.throws(()=>arcConstruction({kind:'tangent',start,end,direction}),/collinear|parallel|finite|tangent/i);
 assert.throws(()=>arcConstruction({kind:'tangent',start,end,direction:5e-324}),/precision|represent|underflow/i);
});

test('exact diameter and original binary64 radial fit are distinct from native realization',()=>{
 for(const radius of [5,-5])for(const clockwise of [false,true]){
  const r=arcConstruction({kind:'radius',start:p(0,0),end:p(6,8),radius,clockwise});point(r.arc.center,p(3,4));near(r.arc.radius,5);near(Math.abs(r.signedSweep),180);
 }
 const nextDown=(v:number)=>{const d=new DataView(new ArrayBuffer(8));d.setFloat64(0,v);d.setBigUint64(0,d.getBigUint64(0)-1n);return d.getFloat64(0);};
 assert.throws(()=>arcConstruction({kind:'radius',start:p(0,0),end:p(6,8),radius:nextDown(5)}),/radius|diameter|chord|fit|solution/i);
 assert.throws(()=>arcConstruction({kind:'radius',start:p(0,0),end:p(2,2),radius:nextDown(Math.SQRT2)}),/radius|diameter|chord|fit|solution/i);
 const above=arcConstruction({kind:'radius',start:p(0,0),end:p(2,2),radius:Math.SQRT2});near(above.arc.radius,Math.SQRT2);
});

test('endpoint arcs survive History edit/reflection and native roundtrip; invalid add retains redo',()=>{
 const arc=arcConstruction({kind:'end-angle',start:p(0,0),end:p(6,0),angle:-270}).arc;
 const h=new History();h.execute({type:'add',entity:{...arc,id:'a',layerId:'0'}});h.execute({type:'rename',name:'Changed'});h.undo();
 const before=h.document,revision=h.revision;
 assert.throws(()=>h.execute({type:'add',entity:{kind:'arc',id:'bad',layerId:'0',center:p(0,0),radius:1,startAngle:0,sweepAngle:0}}));
 assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
 h.execute({type:'edit-geometry',id:'a',geometry:{...arc,radius:5}});
 h.execute({type:'mirror',copies:[{id:'a',newId:'b'}],axisStart:p(0,-1),axisEnd:p(0,1)});
 const reflected=h.document.entities.find(e=>e.id==='b');assert.ok(reflected?.kind==='arc');point(reflected.center,p(-3,3));near(reflected.radius,5);near(reflected.sweepAngle,270);
 h.undo();assert.deepEqual(h.document.entities[0],{...arc,radius:5,id:'a',layerId:'0'});assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
});

test('translated scaled and rotated endpoint constructions retain geometry',()=>{
 const offset=p(1e9,-1e9), end=p(1e9+600,-1e9);
 const r=arcConstruction({kind:'end-angle',start:offset,end,angle:90});
 point(r.arc.center,p(1e9+300,-1e9+300),1e-5);near(r.arc.radius,300*Math.SQRT2,1e-5);point(r.logicalStart,offset,1e-5);point(r.logicalEnd,end,1e-5);
 const rotated=arcConstruction({kind:'tangent',start:p(0,0),end:p(0,6),direction:135});
 check(rotated,p(0,0),p(0,6),p(3,3),3*Math.SQRT2,-90);
});

test('near-full and shallow endpoint angles retain actual native endpoints or explicitly refuse',()=>{
 for(const angle of [.1,359.9]) {
  const r=arcConstruction({kind:'end-angle',start:p(0,0),end:p(6,0),angle});
  point(r.logicalStart,p(0,0));point(r.logicalEnd,p(6,0));near(r.arc.sweepAngle,angle,1e-8);
 }
 assert.throws(()=>arcConstruction({kind:'radius',start:p(0,0),end:p(0,0),radius:5}),/distinct|differ|endpoint/i);
});
