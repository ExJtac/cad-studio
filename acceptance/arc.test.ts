// M2 contract: canonical CCW angles in degrees. Run after implementation lands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, bounds, snapCandidates, serializeDocument, parseDocument } from '../src/cad.ts';
import { readDxf, writeDxf } from '../src/dxf.ts';
import { plotSvg } from '../src/plot.ts';
import { readFileSync, writeFileSync } from 'node:fs';
const close=(actual:number,expected:number)=>assert.ok(Math.abs(actual-expected)<1e-9,`${actual} != ${expected}`);
const arc={kind:'arc' as const,id:'arc1',layerId:'0',center:{x:0,y:0},radius:10,startAngle:350,sweepAngle:40};
test('CCW arc crossing zero has exact analytic bounds and snap coverage',()=>{
 const h=new History(); h.execute({type:'add',entity:arc});
 const b=bounds(h.document.entities)!;
 close(b.minX,10*Math.cos(Math.PI/6)); close(b.maxX,10);
 close(b.minY,-10*Math.sin(Math.PI/18)); close(b.maxY,5);
 const snaps=snapCandidates(h.document.entities[0]).filter(c=>['endpoint','center','quadrant'].includes(c.mode)).map(c=>c.point);
 assert.ok(snaps.some(p=>Math.hypot(p.x,p.y)<1e-9));
 assert.ok(snaps.some(p=>Math.hypot(p.x-10,p.y)<1e-9));
 assert.ok(snaps.some(p=>Math.hypot(p.x-10*Math.cos(Math.PI/18),p.y+10*Math.sin(Math.PI/18))<1e-9));
 assert.ok(snaps.some(p=>Math.hypot(p.x-10*Math.cos(Math.PI/6),p.y-5)<1e-9));
 assert.ok(!snaps.some(p=>Math.hypot(p.x,p.y-10)<1e-9));
 assert.ok(!snaps.some(p=>Math.hypot(p.x+10,p.y)<1e-9));
 assert.deepEqual(parseDocument(serializeDocument(h.document)).entities[0],arc);
});
test('arc output retains an actual curve and DXF ARC',()=>{
 const h=new History(); h.execute({type:'add',entity:arc});
 assert.match(plotSvg(h.document,1),/<path\b/);
 const dxf=writeDxf(h.document);writeFileSync('verification/arc-control.dxf',dxf.source);
 const result=readDxf(dxf.source);
 assert.equal(result.document.entities[0].kind,'arc');
});
test('major CCW arc includes opposite quadrants and excludes +X',()=>{
 const h=new History();h.execute({type:'add',entity:{...arc,startAngle:30,sweepAngle:320}});
 const b=bounds(h.document.entities)!;
 close(b.minX,-10);close(b.maxX,10*Math.cos(Math.PI/18));close(b.minY,-10);close(b.maxY,10);
 const snaps=snapCandidates(h.document.entities[0]).filter(c=>['endpoint','center','quadrant'].includes(c.mode)).map(c=>c.point);
 for(const q of [{x:0,y:10},{x:-10,y:0},{x:0,y:-10}]) assert.ok(snaps.some(p=>Math.hypot(p.x-q.x,p.y-q.y)<1e-9));
 assert.ok(!snaps.some(p=>Math.hypot(p.x-10,p.y)<1e-9));
});
test('independently generated DXF ARC imports exact CCW geometry',()=>{
 const source=readFileSync('acceptance/fixtures/ezdxf-arc.dxf','utf8');
 const result=readDxf(source);const a=result.document.entities[0];
 assert.equal(a.kind,'arc');if(a.kind==='arc') {
 assert.deepEqual(a.center,{x:5,y:-2});close(a.radius,7.5);close(a.startAngle,350);close(a.sweepAngle,40);
 assert.equal(result.document.layers.find(l=>l.id===a.layerId)?.name,'Curves');
 }
 assert.equal(result.document.units,'mm');
});
