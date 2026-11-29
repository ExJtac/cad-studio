import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync,writeFileSync} from 'node:fs';import {join} from 'node:path';
import {History,bounds,snapCandidates,parseDocument,serializeDocument} from '../src/cad.ts';import {polylineSegments} from '../src/polyline.ts';import {selectInRegion} from '../src/selection.ts';import {readDxf,writeDxf} from '../src/dxf.ts';import {trimGeometry} from '../src/edge-edits.ts';import {offsetGeometry} from '../src/offset.ts';
const p=(x:number,y:number)=>({x,y}),v=(x:number,y:number,bulge:number)=>({point:p(x,y),bulge});const near=(a:number,b:number,tol=1e-9)=>assert.ok(Math.abs(a-b)<tol,`${a} != ${b}`);
const shape=(bulge:number)=>({kind:'polyline' as const,closed:false,vertices:[v(0,0,bulge),v(10,0,0)]});
test('signed semicircles follow source traversal and retain exact endpoints',()=>{
 for(const [b,midY] of [[1,-5],[-1,5]]){
  const s=shape(b),segments=polylineSegments(s);assert.equal(segments.length,1);assert.equal(segments[0].kind,'arc');assert.deepEqual(segments[0].start,p(0,0));assert.deepEqual(segments[0].end,p(10,0));
  const h=new History();h.execute({type:'add',entity:{id:'a',layerId:'0',...s}});const box=bounds(h.document.entities)!;near(midY<0?box.minY:box.maxY,midY);
  const mid=snapCandidates(h.document.entities[0]).find(c=>c.mode==='midpoint');assert.ok(mid);near(mid.point.x,5);near(mid.point.y,midY);
  assert.deepEqual(selectInRegion(h.document,p(4.9,midY-.1),p(5.1,midY+.1),'crossing'),['a']);
  assert.deepEqual(selectInRegion(h.document,p(4.9,-.1),p(5.1,.1),'crossing'),[]);
 }
});
test('positive major arc and closed two-vertex closing bulge are real curves',()=>{
 const major=shape(1+Math.SQRT2);const h=new History();h.execute({type:'add',entity:{id:'m',layerId:'0',...major}});const box=bounds(h.document.entities)!;
 near(box.minX,5-5*Math.SQRT2);near(box.maxX,5+5*Math.SQRT2);near(box.minY,-5-5*Math.SQRT2);
 const closed={kind:'polyline' as const,closed:true,vertices:[v(0,0,1),v(10,0,1)]};const seg=polylineSegments(closed);assert.equal(seg.length,2);assert.ok(seg.every(s=>s.kind==='arc'));
 const h2=new History();h2.execute({type:'add',entity:{id:'c',layerId:'0',...closed}});const b=bounds(h2.document.entities)!;near(b.minY,-5);near(b.maxY,5);
});
test('open terminal bulge remains dormant, roundtrips and closes when activated',()=>{
 const s={kind:'polyline' as const,closed:false,vertices:[v(0,0,0),v(10,0,0.75)]};assert.equal(polylineSegments(s).length,1);assert.equal(polylineSegments(s)[0].kind,'line');
 const h=new History();h.execute({type:'add',entity:{id:'p',layerId:'0',...s}});const d=parseDocument(serializeDocument(h.document));assert.deepEqual(d.entities[0],{id:'p',layerId:'0',...s});
 const closed={...s,closed:true};assert.equal(polylineSegments(closed)[1].kind,'arc');
});
test('M7 v3 fixture migrates straight polylines and all identity/facts',()=>{
 const source=JSON.parse(readFileSync('acceptance/fixtures/m7-v3.cadstudio','utf8'));const d=parseDocument(JSON.stringify(source));assert.equal(d.version,17);assert.equal(d.units,source.units);assert.deepEqual(d.layers,source.layers);assert.equal(d.activeLayerId,source.activeLayerId);
 assert.deepEqual(d.entities.map(e=>e.id),source.entities.map((e:{id:string})=>e.id));
 for(const entity of d.entities.filter(e=>e.kind!=='polyline')) assert.deepEqual(entity,entity.kind==='text'?{...source.entities.find((old:{id:string})=>old.id===entity.id),handedness:1}:source.entities.find((old:{id:string})=>old.id===entity.id));
 const poly=d.entities.find(e=>e.kind==='polyline');assert.ok(poly&&poly.kind==='polyline');assert.deepEqual(poly.vertices,source.entities.find((e:{kind:string})=>e.kind==='polyline').points.map((point:unknown)=>({point,bulge:0})));
});
test('independent DXF bulges preserve signs, closing and dormant terminal',()=>{
 const x=readDxf(readFileSync('acceptance/fixtures/ezdxf-bulge.dxf','utf8'));const es=x.document.entities;assert.equal(es.length,2);
 if(es[0].kind!=='polyline'||es[1].kind!=='polyline')assert.fail('expected polylines');
 assert.equal(es[0].closed,true);assert.deepEqual(es[0].vertices.map(x=>x.bulge),[.5,-.25,2,-1]);assert.equal(es[1].closed,false);assert.deepEqual(es[1].vertices.map(x=>x.bulge),[1,.75]);
 if(process.env.CAD_OUTPUT_DIR)writeFileSync(join(process.env.CAD_OUTPUT_DIR,'bulge-control.dxf'),writeDxf(x.document).source);
});
test('curved polyline boundary participates in analytic trim and offset preserves an active arc',()=>{
 const boundary=shape(1);const target={kind:'line' as const,start:p(5,-10),end:p(5,0)};
 const result=trimGeometry(target,[boundary],p(5,-8));assert.equal(result.length,1);if(result[0].kind==='line'){near(result[0].start.y,-5);near(result[0].end.y,0);}else assert.fail('expected line');
 const offset=offsetGeometry(boundary,1,p(5,-8));assert.equal(offset.length,1);assert.equal(offset[0].kind,'polyline');if(offset[0].kind==='polyline'){near(offset[0].vertices[0].point.x,-1);near(offset[0].vertices[1].point.x,11);assert.equal(offset[0].vertices[0].bulge,1);}
});
test('shallow nonzero bulge preserves representable sagitta and bounds',()=>{
 const s=shape(1e-8),segments=polylineSegments(s);
 assert.equal(segments[0].kind,'arc');const h=new History();h.execute({type:'add',entity:{id:'shallow',layerId:'0',...s}});
 const midpoint=snapCandidates(h.document.entities[0]).find(c=>c.mode==='midpoint');assert.ok(midpoint);near(midpoint.point.x,5,1e-7);near(midpoint.point.y,-5e-8,1e-10);const box=bounds(h.document.entities)!;near(box.minY,-5e-8,1e-10);
});
test('rotated shallow segment keeps its signed midpoint; extreme bulge rejects',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'s',layerId:'0',...shape(1e-8)}});h.execute({type:'rotate',ids:['s'],base:p(0,0),angle:90});
 const middle=snapCandidates(h.document.entities[0]).find(c=>c.mode==='midpoint');assert.ok(middle);near(middle.point.x,5e-8,1e-10);near(middle.point.y,5,1e-7);
 assert.throws(()=>polylineSegments(shape(1e-320)),/precision|range|represent/i);
});
test('shallow symmetric cardinal quadrant coincides with analytic midpoint',()=>{
 for(const bulge of [1e-8,-1e-8,1,-1,2,-2]){
  const h=new History();h.execute({type:'add',entity:{id:'q',layerId:'0',...shape(bulge)}});
  const candidates=snapCandidates(h.document.entities[0]);const mid=candidates.find(c=>c.mode==='midpoint');assert.ok(mid);
  const quadrants=candidates.filter(c=>c.mode==='quadrant');assert.ok(quadrants.length);
  const nearest=quadrants.reduce((a,b)=>Math.hypot(a.point.x-mid.point.x,a.point.y-mid.point.y)<Math.hypot(b.point.x-mid.point.x,b.point.y-mid.point.y)?a:b);
  near(nearest.point.x,mid.point.x,1e-10);near(nearest.point.y,mid.point.y,1e-10);
 }
});

test('reversing traversal and bulge sign describes the same arc; transforms preserve bulge',()=>{
 const forward=shape(-1), reverse={kind:'polyline' as const,closed:false,vertices:[v(10,0,1),v(0,0,0)]};
 const a=new History(),b=new History();a.execute({type:'add',entity:{id:'p',layerId:'0',...forward}});b.execute({type:'add',entity:{id:'p',layerId:'0',...reverse}});
 assert.deepEqual(bounds(a.document.entities),bounds(b.document.entities));
 a.execute({type:'rotate',ids:['p'],base:p(0,0),angle:90});a.execute({type:'scale',ids:['p'],base:p(0,0),factor:2});
 const entity=a.document.entities[0];assert.equal(entity.kind,'polyline');if(entity.kind==='polyline'){assert.equal(entity.vertices[0].bulge,-1);near(entity.vertices[1].point.x,0);near(entity.vertices[1].point.y,20);}
});
test('native versions reject polyline fields from other schemas',()=>{
 const v3=JSON.parse(readFileSync('acceptance/fixtures/m7-v3.cadstudio','utf8'));const i=v3.entities.findIndex((e:{kind:string})=>e.kind==='polyline');
 v3.entities[i]={...v3.entities[i],vertices:[v(0,0,1),v(10,0,0)]};assert.throws(()=>parseDocument(JSON.stringify(v3)));
 const h=new History();h.execute({type:'add',entity:{id:'p',layerId:'0',...shape(1)}});const v4=JSON.parse(serializeDocument(h.document));v4.entities[0].points=[p(0,0),p(10,0)];assert.throws(()=>parseDocument(JSON.stringify(v4)));
});
test('shallow drawable boundary reports Trim precision limit explicitly',()=>{
 assert.throws(()=>trimGeometry({kind:'line',start:p(5,-1),end:p(5,1)},[shape(1e-8)],p(5,-.5)),/boundary.*precision|precision.*boundary/i);
});
