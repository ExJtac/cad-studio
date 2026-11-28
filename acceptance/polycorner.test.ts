import {test} from 'node:test';import assert from 'node:assert/strict';
import {polylineCornerGeometry} from '../src/polyline-corner.ts';import {writeFileSync} from 'node:fs';import {writeDxf} from '../src/dxf.ts';import {polylineSegments} from '../src/polyline.ts';import {History,parseDocument,serializeDocument} from '../src/cad.ts';
const p=(x:number,y:number)=>({x,y}),v=(x:number,y:number,bulge=0)=>({point:p(x,y),bulge}),near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
const L={kind:'polyline' as const,closed:false,vertices:[v(0,0),v(10,0),v(10,10,.75)]};
test('single L radius2 inserts tangent arc with signed bulge',()=>{
 const r=polylineCornerGeometry(L,{kind:'fillet',radius:2},2,true);assert.deepEqual(r.applied,[2]);assert.deepEqual(r.skipped,[]);assert.equal(r.joins.length,0);
 assert.equal(r.polyline.vertices.length,4);assert.deepEqual(r.polyline.vertices[0],v(0,0));assert.deepEqual(r.polyline.vertices[1].point,p(8,0));near(r.polyline.vertices[1].bulge,Math.SQRT2-1);assert.deepEqual(r.polyline.vertices[2],v(10,2));assert.deepEqual(r.polyline.vertices[3],v(10,10,.75));
});
test('reversed L fillet uses negative bulge; ordered chamfer uses 2 then 3',()=>{
 const reversed={kind:'polyline' as const,closed:false,vertices:[v(10,10),v(10,0),v(0,0)]};const f=polylineCornerGeometry(reversed,{kind:'fillet',radius:2},2,true);
 assert.deepEqual(f.polyline.vertices[1].point,p(10,2));near(f.polyline.vertices[1].bulge,1-Math.SQRT2);assert.deepEqual(f.polyline.vertices[2].point,p(8,0));
 const c=polylineCornerGeometry(L,{kind:'chamfer',firstDistance:2,secondDistance:3},2,true);assert.deepEqual(c.polyline.vertices,[v(0,0),v(8,0),v(10,3),v(10,10,.75)]);
});
test('no-trim preserves original and adds standalone tangent joins',()=>{
 const r=polylineCornerGeometry(L,{kind:'fillet',radius:2},2,false);assert.deepEqual(r.polyline,L);assert.deepEqual(r.applied,[2]);assert.equal(r.joins.length,1);assert.equal(r.joins[0].kind,'arc');
});
test('adjacent conflicting setbacks skip both symmetrically',()=>{
 const s={kind:'polyline' as const,closed:false,vertices:[v(0,0),v(4,0),v(4,4),v(8,4)]};
 const r=polylineCornerGeometry(s,{kind:'fillet',radius:3},'all',true);assert.deepEqual(r.polyline,s);assert.deepEqual(r.applied,[]);assert.deepEqual(r.skipped.map(x=>x.vertex).sort(),[2,3]);assert.ok(r.skipped.every(x=>x.reason));
});
test('mixed source preserves unrelated active curve and dormant terminal bulge',()=>{
 const s={kind:'polyline' as const,closed:false,vertices:[v(0,0,1),v(10,0),v(10,10),v(20,10,.5)]};const r=polylineCornerGeometry(s,{kind:'fillet',radius:2},3,true);
 assert.deepEqual(r.polyline.vertices[0],v(0,0,1));assert.deepEqual(r.polyline.vertices.at(-1),v(20,10,.5));assert.deepEqual(r.applied,[3]);
 const skipped=polylineCornerGeometry(s,{kind:'fillet',radius:2},2,true);assert.deepEqual(skipped.polyline,s);assert.deepEqual(skipped.applied,[]);assert.ok(skipped.skipped.some(x=>x.vertex===2&&/curve|arc|straight/i.test(x.reason)));
});
test('history treats one polyline corner as atomic identity-preserving edit',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'p',layerId:'0',...L}});const before=h.document;
 h.applyPolylineCorners('p',{kind:'fillet',radius:2},2,true,()=> 'join');const after=h.document;
 assert.equal(after.entities.length,1);assert.equal(after.entities[0].id,'p');assert.deepEqual(parseDocument(serializeDocument(after)),after);h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
});
test('all applies unrelated corner while reporting conflicting pair',()=>{
 const s={kind:'polyline' as const,closed:false,vertices:[v(0,0),v(4,0),v(4,4),v(20,4),v(20,20)]};
 const r=polylineCornerGeometry(s,{kind:'fillet',radius:3},'all',true);assert.deepEqual(r.applied,[4]);assert.deepEqual(r.skipped.map(x=>x.vertex).sort(),[2,3]);
 assert.deepEqual(r.polyline.vertices.slice(0,3),s.vertices.slice(0,3));
});
test('touching setbacks on closed square skip every adjacent pair',()=>{
 const s={kind:'polyline' as const,closed:true,vertices:[v(0,0),v(4,0),v(4,4),v(0,4)]};
 const r=polylineCornerGeometry(s,{kind:'fillet',radius:2},'all',true);assert.deepEqual(r.polyline,s);assert.deepEqual(r.applied,[]);assert.deepEqual(r.skipped.map(x=>x.vertex).sort(),[1,2,3,4]);
});
test('no-trim all adds each independently feasible corner even when joins overlap',()=>{
 const s={kind:'polyline' as const,closed:true,vertices:[v(0,0),v(10,0),v(10,10),v(0,10)]};
 const trim=polylineCornerGeometry(s,{kind:'fillet',radius:6},'all',true);assert.deepEqual(trim.applied,[]);assert.deepEqual(trim.skipped.map(x=>x.vertex).sort(),[1,2,3,4]);
 const r=polylineCornerGeometry(s,{kind:'fillet',radius:6},'all',false);assert.deepEqual(r.polyline,s);assert.deepEqual(r.applied,[1,2,3,4]);assert.equal(r.joins.length,4);assert.ok(r.joins.every(x=>x.kind==='arc'));
});

test('near-straight representable corners retain requested radius after rotation',()=>{
 for(const degrees of [1e-8,-1e-8,1e-10,-1e-10,1,-1,90,-90])for(const rotation of [0,90]){
  const theta=degrees*Math.PI/180;const rotate=(x:number,y:number)=>rotation===0?p(x,y):p(-y,x);
  const source={kind:'polyline' as const,closed:false,vertices:[{point:rotate(-10,0),bulge:0},{point:rotate(0,0),bulge:0},{point:rotate(10*Math.cos(theta),10*Math.sin(theta)),bulge:0}]};
  const result=polylineCornerGeometry(source,{kind:'fillet',radius:2},2,true);assert.deepEqual(result.applied,[2]);
  const curved=polylineSegments(result.polyline).find(s=>s.kind==='arc');assert.ok(curved&&curved.kind==='arc');near(curved.arc.radius,2);
  assert.deepEqual(result.polyline.vertices[0],source.vertices[0]);assert.deepEqual(result.polyline.vertices.at(-1),source.vertices.at(-1));
 }
});
test('export shallow and quarter-circle fillet bulges for independent DXF validation',()=>{
 const h=new History();const theta=1e-8*Math.PI/180;
 const shallow={kind:'polyline' as const,closed:false,vertices:[v(-10,0),v(0,0),v(10*Math.cos(theta),10*Math.sin(theta))]};
 h.execute([{type:'add',entity:{id:'shallow',layerId:'0',...shallow}},{type:'add',entity:{id:'quarter',layerId:'0',...L}}]);
 h.applyPolylineCorners('shallow',{kind:'fillet',radius:2},2,true,()=> 'unused1');h.applyPolylineCorners('quarter',{kind:'fillet',radius:2},2,true,()=> 'unused2');
 writeFileSync('verification/polycorner-control.dxf',writeDxf(h.document).source);
});
