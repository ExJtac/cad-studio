import {test} from 'node:test';import assert from 'node:assert/strict';import {writeFileSync} from 'node:fs';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';import {writeDxf} from '../src/dxf.ts';
const p=(x:number,y:number)=>({x,y}),v=(x:number,y:number,bulge=0)=>({point:p(x,y),bulge}),near=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
const mixed={kind:'polyline' as const,closed:false,vertices:[v(0,0,1),v(10,0,-1),v(20,0,1+Math.SQRT2),v(30,0,.75)]};
test('explode preserves independent analytic signed minor/major arcs and dormant endpoint',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'source',layerId:'0',...mixed}});const before=h.document;let n=0;
 const report=h.explodePolylines(['source'],()=>`piece-${++n}`);assert.equal(report.changed,true);assert.deepEqual(report.explodedIds,['source']);assert.deepEqual(report.pieceIds,['piece-1','piece-2','piece-3']);assert.deepEqual(report.skipped,[]);
 assert.equal(h.document.entities.length,3);const [a,b,c]=h.document.entities;assert.ok(a.kind==='arc'&&b.kind==='arc'&&c.kind==='arc');if(a.kind==='arc'&&b.kind==='arc'&&c.kind==='arc'){
 near(a.center.x,5);near(a.center.y,0);near(a.radius,5);near(a.startAngle,180);near(a.sweepAngle,180);
 near(b.center.x,15);near(b.center.y,0);near(b.radius,5);near(b.startAngle,0);near(b.sweepAngle,180);
 near(c.center.x,25);near(c.center.y,-5);near(c.radius,5*Math.SQRT2);near(c.startAngle,135);near(c.sweepAngle,270);
 }
 assert.ok(h.document.entities.every(e=>e.layerId==='0'));const after=h.document;assert.deepEqual(parseDocument(serializeDocument(after)),after);writeFileSync('verification/explode-control.dxf',writeDxf(after).source);
 h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
 h.execute({type:'move',ids:['piece-1'],delta:p(1,2)});const moved=h.document.entities.find(e=>e.id==='piece-1');if(moved?.kind==='arc'){near(moved.center.x,6);near(moved.center.y,2);}else assert.fail('expected independently editable arc');
});
test('closed polyline explode includes final curved closing edge',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'closed',layerId:'0',kind:'polyline',closed:true,vertices:[v(0,0),v(10,0),v(10,10,-1)]}});let n=0;const r=h.explodePolylines(['closed'],()=>`p${++n}`);assert.equal(r.pieceIds.length,3);
 const a=h.document.entities.find(e=>e.id==='p3');assert.equal(a?.kind,'arc');if(a?.kind==='arc'){near(a.center.x,5);near(a.center.y,5);near(a.radius,Math.sqrt(50));near(a.startAngle,225);near(a.sweepAngle,180);}
});
test('unsupported selected entity is retained and reported; all results use source layer',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'trade',name:'Trade',color:'#00ff00',visible:true,locked:false}});
 h.execute([{type:'add',entity:{id:'line',layerId:'0',kind:'line',start:p(-1,0),end:p(-1,1)}},{type:'add',entity:{id:'poly',layerId:'trade',...mixed}}]);let n=0;
 const r=h.explodePolylines(['line','poly'],()=>`new${++n}`);assert.deepEqual(r.explodedIds,['poly']);assert.deepEqual(r.skipped,[{id:'line',kind:'line'}]);assert.ok(h.document.entities.some(e=>e.id==='line'));assert.ok(r.pieceIds.every(id=>h.document.entities.find(e=>e.id===id)?.layerId==='trade'));
});
test('duplicate output IDs and locked eligible source abort all without history changes',()=>{
 for(const mode of ['duplicate','locked','hidden']){
  const h=new History();h.execute({type:'put-layer',layer:{id:'trade',name:'Trade',color:'#00ff00',visible:true,locked:false}});
  h.execute([{type:'add',entity:{id:'first',layerId:'0',...mixed}},{type:'add',entity:{id:'second',layerId:'trade',...mixed}}]);
  if(mode!=='duplicate')h.execute({type:'put-layer',layer:{id:'trade',name:'Trade',color:'#00ff00',visible:mode!=='hidden',locked:mode==='locked'}});
  const before=h.document,revision=h.revision;let n=0;assert.throws(()=>h.explodePolylines(['first','second'],()=> mode==='duplicate'?'same':`new${++n}`));assert.equal(h.document,before);assert.equal(h.revision,revision);
 }
});
test('shallow drawable curve refuses lossy explode with actionable recovery',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'shallow',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0,1e-8),v(10,0)]}});const before=h.document,revision=h.revision;
 assert.throws(()=>h.explodePolylines(['shallow'],()=> 'new'),e=>/shallow/i.test(String(e))&&/segment 1/i.test(String(e))&&/keep the polyline|nearer the origin/i.test(String(e)));assert.equal(h.document,before);assert.equal(h.revision,revision);
});
test('two-source valid explode is one transaction; tiny semicircle remains representable',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'one',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0),v(10,0),v(10,5)]}},{type:'add',entity:{id:'tiny',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0,1),v(1e-8,0)]}}]);const before=h.document;let n=0;
 const r=h.explodePolylines(['one','tiny'],()=>`new-${++n}`);assert.deepEqual(r.explodedIds,['one','tiny']);assert.equal(r.pieceIds.length,3);const a=h.document.entities.find(e=>e.id==='new-3');assert.equal(a?.kind,'arc');if(a?.kind==='arc'){near(a.radius,5e-9,1e-18);near(a.center.x,5e-9,1e-18);near(a.sweepAngle,180);}
 const after=h.document;h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
});
test('unsupported-only no-op and shallow precision failure preserve redo',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'line',layerId:'0',kind:'line',start:p(0,0),end:p(1,1)}},{type:'add',entity:{id:'shallow',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0,1e-8),v(10,0)]}}]);h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
 const r=h.explodePolylines(['line'],()=> 'unused');assert.equal(r.changed,false);assert.deepEqual(r.skipped,[{id:'line',kind:'line'}]);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
 assert.throws(()=>h.explodePolylines(['shallow'],()=> 'new'),e=>/shallow/i.test(String(e))&&/segment 1/i.test(String(e))&&/keep the polyline|nearer the origin/i.test(String(e)));assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);assert.equal(h.redo(),true);
});
