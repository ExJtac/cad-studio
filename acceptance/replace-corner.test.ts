import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';import {polylineSegments} from '../src/polyline.ts';import {polylineCornerGeometry} from '../src/polyline-corner.ts';
const p=(x:number,y:number)=>({x,y}),v=(x:number,y:number,bulge=0)=>({point:p(x,y),bulge});const b=Math.SQRT2-1;
const fixture=parseDocument(readFileSync('acceptance/fixtures/m10-rounded-v4.cadstudio','utf8'));const L=fixture.entities.find(e=>e.id==='rounded-L');const square=fixture.entities.find(e=>e.id==='rounded-square');
assert.ok(L?.kind==='polyline'&&square?.kind==='polyline');
const shape=(e:typeof L)=>({kind:'polyline' as const,closed:e.closed,vertices:e.vertices});
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
function cyclic(actual:readonly {point:{x:number,y:number},bulge:number}[],expected:readonly {point:{x:number,y:number},bulge:number}[]){assert.equal(actual.length,expected.length);assert.ok(expected.some((_,i)=>actual.every((v,j)=>{const e=expected[(i+j)%expected.length];return Math.abs(v.point.x-e.point.x)<1e-8&&Math.abs(v.point.y-e.point.y)<1e-8&&Math.abs(v.bulge-e.bulge)<1e-8;})));}
test('rounded L radius2 changes to1 and removes to exact sharp corner',()=>{
 const small=polylineCornerGeometry(shape(L),{kind:'fillet',radius:1},2,true);assert.deepEqual(small.applied,[2]);const a=small.polyline.vertices;assert.equal(a.length,4);near(a[1].point.x,9);near(a[1].point.y,0);near(a[1].bulge,b);near(a[2].point.x,10);near(a[2].point.y,1);assert.deepEqual(a.at(-1),v(10,10,.75));
 const sharp=polylineCornerGeometry(shape(L),{kind:'fillet',radius:0},2,true);assert.deepEqual(sharp.polyline.vertices,[v(0,0),v(10,0),v(10,10,.75)]);
});
test('closed rounded square All removes to sharp square and changes radius',()=>{
 const sharp=polylineCornerGeometry(shape(square),{kind:'fillet',radius:0},'all',true);cyclic(sharp.polyline.vertices,[v(0,0),v(10,0),v(10,10),v(0,10)]);
 const small=polylineCornerGeometry(shape(square),{kind:'fillet',radius:1},'all',true);cyclic(small.polyline.vertices,[v(1,0),v(9,0,b),v(10,1),v(10,9,b),v(9,10),v(1,10,b),v(0,9),v(0,1,b)]);
});
test('mixed curved source preserves unrelated arc and terminal dormant bulge',()=>{
 const mixed={kind:'polyline' as const,closed:false,vertices:[v(0,0,1),v(10,0),v(10,8,-b),v(12,10),v(20,10,.5)]};
 const result=polylineCornerGeometry(mixed,{kind:'fillet',radius:1},3,true);assert.deepEqual(result.polyline.vertices[0],v(0,0,1));assert.deepEqual(result.polyline.vertices.at(-1),v(20,10,.5));near(result.polyline.vertices[2].point.y,9);near(result.polyline.vertices[2].bulge,-b);near(result.polyline.vertices[3].point.x,11);
});
test('replacement is atomic and identity preserving across history/native',()=>{
 const h=new History(fixture);const before=h.document;h.applyPolylineCorners('rounded-L',{kind:'fillet',radius:1},2,true,()=> 'unused');const after=h.document;
 assert.equal(after.entities.find(e=>e.id==='rounded-L')?.layerId,'0');assert.equal(after.entities.length,before.entities.length);assert.deepEqual(parseDocument(serializeDocument(after)),after);h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
});
test('M10-produced rounded fixture works across closed seam',()=>{
 const d=parseDocument(readFileSync('acceptance/fixtures/m10-produced-v4.cadstudio','utf8'));const sq=d.entities.find(e=>e.id==='square');assert.ok(sq?.kind==='polyline');
 const sharp=polylineCornerGeometry(shape(sq),{kind:'fillet',radius:0},'all',true);cyclic(sharp.polyline.vertices,[v(0,0),v(10,0),v(10,10),v(0,10)]);
 const small=polylineCornerGeometry(shape(sq),{kind:'fillet',radius:1},'all',true);cyclic(small.polyline.vertices,[v(1,0),v(9,0,b),v(10,1),v(10,9,b),v(9,10),v(1,10,b),v(0,9),v(0,1,b)]);
});
test('no-trim existing arc adds independent replacement and zero is no-op',()=>{
 const r=polylineCornerGeometry(shape(L),{kind:'fillet',radius:1},2,false);assert.deepEqual(r.polyline,shape(L));assert.equal(r.joins.length,1);assert.equal(r.joins[0].kind,'arc');
 const h=new History(fixture);h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document;const result=h.applyPolylineCorners('rounded-L',{kind:'fillet',radius:0},2,false,()=> 'unused');assert.equal(result.changed,false);assert.equal(h.document,before);assert.equal(h.canRedo,true);
});
test('non-tangent intervening arc is replaced using straight supports',()=>{
 const s={kind:'polyline' as const,closed:false,vertices:[v(0,0),v(8,0,.2),v(10,2),v(10,10,.75)]};const r=polylineCornerGeometry(s,{kind:'fillet',radius:1},2,true);assert.deepEqual(r.applied,[2]);near(r.polyline.vertices[1].point.x,9);near(r.polyline.vertices[1].bulge,b);near(r.polyline.vertices[2].point.y,1);assert.deepEqual(r.polyline.vertices.at(-1),v(10,10,.75));const zero=polylineCornerGeometry(s,{kind:'fillet',radius:0},2,true);assert.deepEqual(zero.polyline.vertices,[v(0,0),v(10,0),v(10,10,.75)]);
});
test('parallel support span fails explicitly without consuming history',()=>{
 const s={kind:'polyline' as const,closed:false,vertices:[v(0,0),v(8,0,.2),v(10,2),v(20,2,.75)]};const h=new History();h.execute({type:'add',entity:{id:'p',layerId:'0',...s}});const before=h.document,revision=h.revision;
 const r=h.applyPolylineCorners('p',{kind:'fillet',radius:1},2,true,()=> 'unused');assert.deepEqual(r.applied,[]);assert.ok(r.skipped.some(x=>x.vertex===2&&/parallel/i.test(x.reason)));assert.equal(r.changed,false);assert.equal(h.document,before);assert.equal(h.revision,revision);
});
test('replace/remove shallow rounded corners preserves radius, sign and source endpoints',()=>{
 for(const degrees of [1e-8,-1e-8,1,-1,90,-90]){
  const theta=degrees*Math.PI/180;const s={kind:'polyline' as const,closed:false,vertices:[v(-10,0),v(0,0),v(10*Math.cos(theta),10*Math.sin(theta),.5)]};
  const rounded=polylineCornerGeometry(s,{kind:'fillet',radius:2},2,true).polyline;
  const changed=polylineCornerGeometry(rounded,{kind:'fillet',radius:1},2,true);assert.deepEqual(changed.applied,[2]);
  const curve=polylineSegments(changed.polyline).find(s=>s.kind==='arc');assert.ok(curve?.kind==='arc');near(curve.arc.radius,1);assert.equal(Math.sign(curve.bulge),Math.sign(degrees));
  assert.deepEqual(changed.polyline.vertices[0],s.vertices[0]);assert.deepEqual(changed.polyline.vertices.at(-1),s.vertices.at(-1));
  const sharp=polylineCornerGeometry(rounded,{kind:'fillet',radius:0},2,true);assert.equal(sharp.polyline.vertices.length,3);near(sharp.polyline.vertices[1].point.x,0);near(sharp.polyline.vertices[1].point.y,0);
 }
});
