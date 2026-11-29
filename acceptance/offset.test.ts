import {test} from 'node:test';import assert from 'node:assert/strict';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';import {offsetGeometry} from '../src/offset.ts';import {writeDxf} from '../src/dxf.ts';import {writeFileSync} from 'node:fs';import {join} from 'node:path';
const p=(x:number,y:number)=>({x,y});
const singleOffset=(...args:Parameters<typeof offsetGeometry>)=>{const result=offsetGeometry(...args);assert.equal(result.length,1);return result[0];};
const L={kind:'polyline' as const,closed:false,vertices:[p(0,0),p(10,0),p(10,10)].map(point=>({point,bulge:0}))};
const square={kind:'polyline' as const,closed:true,vertices:[p(0,0),p(10,0),p(10,10),p(0,10)].map(point=>({point,bulge:0}))};
test('open L is a single oriented mitered path on either side',()=>{
 assert.deepEqual(singleOffset(L,2,p(5,3)),{kind:'polyline',closed:false,vertices:[p(0,2),p(8,2),p(8,10)].map(point=>({point,bulge:0}))});
 assert.deepEqual(singleOffset(L,2,p(5,-3)),{kind:'polyline',closed:false,vertices:[p(0,-2),p(12,-2),p(12,10)].map(point=>({point,bulge:0}))});
});
test('closed square and simple concave polygon preserve direction without collapse',()=>{
 assert.deepEqual(singleOffset(square,2,p(5,5)),{kind:'polyline',closed:true,vertices:[p(2,2),p(8,2),p(8,8),p(2,8)].map(point=>({point,bulge:0}))});
 assert.throws(()=>singleOffset(square,6,p(5,5)));
 const concave={kind:'polyline' as const,closed:true,vertices:[p(0,0),p(8,0),p(8,3),p(3,3),p(3,8),p(0,8)].map(point=>({point,bulge:0}))};
 assert.deepEqual(singleOffset(concave,1,p(1.5,1.5)),{kind:'polyline',closed:true,vertices:[p(1,1),p(7,1),p(7,2),p(2,2),p(2,7),p(1,7)].map(point=>({point,bulge:0}))});
});
test('line, circle, arc offsets retain analytic type and reject degenerate radius',()=>{
 const l={kind:'line' as const,start:p(0,0),end:p(10,0)};
 assert.deepEqual(singleOffset(l,2,p(5,3)),{kind:'line',start:p(0,2),end:p(10,2)});
 const c={kind:'circle' as const,center:p(0,0),radius:5};
 assert.deepEqual(singleOffset(c,2,p(0,0)),{kind:'circle',center:p(0,0),radius:3});assert.throws(()=>singleOffset(c,5,p(0,0)));
 const a={kind:'arc' as const,center:p(0,0),radius:5,startAngle:350,sweepAngle:40};
 assert.deepEqual(singleOffset(a,2,p(10,0)),{...a,radius:7});
});
test('ambiguous, on-stroke, self-crossing and invalid offsets reject',()=>{
 for(const [shape,distance,side] of [[L,0,p(5,3)],[L,2,p(5,0)],[square,2,p(5,0)],[{kind:'polyline',closed:true,vertices:[p(0,0),p(10,10),p(0,10),p(10,0)].map(point=>({point,bulge:0}))},1,p(5,5)]] as const) assert.throws(()=>singleOffset(shape,distance,side));
});
test('repeated offsets keep source, layer, identities, history and native/DXF facts',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'trade',name:'Trade',color:'#00ff00',visible:true,locked:false}});
 h.execute({type:'add',entity:{id:'source',layerId:'trade',...L}});const before=h.document;
 h.execute({type:'offset',targetId:'source',newIds:['one'],distance:2,side:p(5,3)});h.execute({type:'offset',targetId:'source',newIds:['two'],distance:2,side:p(5,-3)});
 assert.deepEqual(new Set(h.document.entities.map(e=>e.id)),new Set(['source','one','two']));assert.ok(h.document.entities.every(e=>e.layerId==='trade'));
 assert.deepEqual(h.document.entities[0],{id:'source',layerId:'trade',...L});assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
 if(process.env.CAD_OUTPUT_DIR)writeFileSync(join(process.env.CAD_OUTPUT_DIR,'offset-control.dxf'),writeDxf(h.document).source);
 h.undo();h.undo();assert.deepEqual(h.document,before);h.redo();h.redo();assert.equal(h.document.entities.length,3);
 const old=h.document;assert.throws(()=>h.execute({type:'offset',targetId:'source',newIds:['one'],distance:2,side:p(5,3)}));assert.equal(h.document,old);
});
test('locked and hidden source cannot be offset',()=>{
 for(const hidden of [false,true]){const h=new History();h.execute({type:'add',entity:{id:'source',layerId:'0',...L}});h.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:!hidden,locked:!hidden}});const d=h.document;assert.throws(()=>h.execute({type:'offset',targetId:'source',newIds:['new'],distance:2,side:p(5,3)}));assert.equal(h.document,d);}
});
test('equidistant open segments with conflicting oriented sides reject ambiguity',()=>{
 const shape={kind:'polyline' as const,closed:false,vertices:[p(0,0),p(10,0),p(12,0),p(12,8),p(-2,8),p(-2,4),p(0,4),p(10,4)].map(point=>({point,bulge:0}))};
 assert.throws(()=>singleOffset(shape,1,p(5,2)));
});
test('offsets cannot silently change requested distance at large coordinates',()=>{
 const dist=(shape:ReturnType<typeof singleOffset>,origin:number)=>{
  assert.equal(shape.kind,'line');if(shape.kind!=='line')return 0;
  return ((shape.start.y-origin)-(shape.start.x-origin))/Math.SQRT2;
 };
 const origin={kind:'line' as const,start:p(0,0),end:p(10,10)};
 const working=singleOffset(origin,2,p(0,10));assert.ok(Math.abs(dist(working,0)-2)<1e-12);
 const representable=singleOffset({kind:'line',start:p(1e16,1e16),end:p(1e16+10,1e16)},4,p(1e16,1e16+10));assert.equal(representable.kind,'line');if(representable.kind==='line')assert.equal(representable.start.y-1e16,4);
 const large={kind:'line' as const,start:p(1e16,1e16),end:p(1e16+10,1e16+10)};
 try{const result=singleOffset(large,2,p(1e16,1e16+10));assert.ok(Math.abs(dist(result,1e16)-2)<1e-12,'large-coordinate line offset changed physical distance');}catch(e){if(e instanceof assert.AssertionError) throw e;assert.match(String(e),/represent|precision/i);}
 try{const result=singleOffset({kind:'circle',center:p(0,0),radius:1e16},3,p(2e16,0));assert.equal(result.kind,'circle');if(result.kind==='circle')assert.equal(result.radius-1e16,3,'large-radius offset changed radial distance');}catch(e){if(e instanceof assert.AssertionError) throw e;assert.match(String(e),/represent|precision/i);}
});
test('result-set ID validation rejects wrong count and existing IDs without losing redo',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'source',layerId:'0',...L}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
 for(const newIds of [[],['same','same'],['source']]){
  assert.throws(()=>h.execute({type:'offset',targetId:'source',newIds,distance:2,side:p(5,3)}));assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
 }
 const result=h.offsetEntity('source',2,p(5,3),()=> 'new');assert.equal(result.changed,true);assert.deepEqual(result.outputIds,['new']);assert.equal(h.document.entities[0].id,'source');assert.equal(h.document.entities[1].layerId,'0');h.undo();assert.deepEqual(h.document,before);
});
