import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {readDxf,writeDxf} from './dxf.ts';
const output=process.env.CAD_OUTPUT_DIR;
if (!output) throw new Error('Set CAD_OUTPUT_DIR to an external directory with m41-independent.dxf.');
const dir=resolve(output);
if(dir===process.cwd()||dir.startsWith(process.cwd()+'/')) throw new Error('CAD_OUTPUT_DIR must be outside the checkout.');

test('independent ezdxf constant, variable, closing and curved widths',()=>{
 const result=readDxf(readFileSync(join(dir,'m41-independent.dxf'),'utf8'));
 const polylines=result.document.entities.filter(e=>e.kind==='polyline');assert.equal(polylines.length,3);
 assert.deepEqual(polylines[0].vertices.map(v=>v.width),[{start:2,end:2},{start:2,end:2}]);
 assert.equal(polylines[1].closed,true);
 assert.deepEqual(polylines[1].vertices.map(v=>v.width),[{start:2,end:6},{start:4,end:8},{start:1,end:3}]);
 assert.deepEqual(polylines[2].vertices[0].width,{start:2,end:2});assert.equal(polylines[2].vertices[0].bulge,1);
 const exported=writeDxf(result.document);writeFileSync(join(dir,'m41-export.dxf'),exported.source);
 const round=readDxf(exported.source);assert.deepEqual(round.document.entities.map(e=>e.kind==='polyline'?e.vertices:[]),polylines.map(e=>e.vertices));
});

test('simultaneous nonzero constant and variable widths are reported, not silently flattened',()=>{
 const result=readDxf(readFileSync(join(dir,'m41-conflict.dxf'),'utf8'));
 assert.equal(result.document.entities.length,1);assert.equal(result.document.entities[0].kind,'line');
 assert.ok(result.warnings.some(w=>/ambiguous|width/i.test(w)));
});

test('Break exports sliced straight and bulged taper widths as genuine DXF facts', async()=>{
 const {History}=await import('./cad.ts');const h=new History();
 h.execute({type:'add',entity:{kind:'polyline',id:'straight',layerId:'0',closed:false,vertices:[{point:{x:0,y:0},bulge:0,width:{start:2,end:6}},{point:{x:10,y:0},bulge:0}]}});
 h.breakEntity('straight',{x:2,y:0},{x:8,y:0},()=> 'straight-second');
 h.execute({type:'add',entity:{kind:'polyline',id:'arc',layerId:'0',closed:false,vertices:[{point:{x:5,y:20},bulge:Math.SQRT2-1,width:{start:2,end:4}},{point:{x:0,y:25},bulge:0}]}});
 const a=Math.PI/8,b=3*Math.PI/8;h.breakEntity('arc',{x:5*Math.cos(a),y:20+5*Math.sin(a)},{x:5*Math.cos(b),y:20+5*Math.sin(b)},()=> 'arc-second');
 writeFileSync(join(dir,'m43-fragments.dxf'),writeDxf(h.document).source);
});

test('Join exports reversed taper and curved widths with correct outgoing channels', async()=>{
 const {History}=await import('./cad.ts');const h=new History();
 h.execute([{type:'add',entity:{kind:'polyline',id:'seed',layerId:'0',closed:false,vertices:[{point:{x:0,y:0},bulge:0,width:{start:2,end:6}},{point:{x:10,y:0},bulge:0}]}},
  {type:'add',entity:{kind:'polyline',id:'reverse',layerId:'0',closed:false,vertices:[{point:{x:20,y:0},bulge:-1,width:{start:8,end:4}},{point:{x:10,y:0},bulge:0}]}}]);
 h.joinEntities('seed',['reverse']);writeFileSync(join(dir,'m44-joined.dxf'),writeDxf(h.document).source);
});

test('Trim exports straight and curved retained taper widths and bulges', async()=>{
 const {History}=await import('./cad.ts');const h=new History(),a=Math.PI/8,b=3*Math.PI/8;
 h.execute([{type:'add',entity:{kind:'polyline',id:'straight',layerId:'0',closed:false,vertices:[{point:{x:0,y:0},bulge:0,width:{start:2,end:6}},{point:{x:10,y:0},bulge:0}]}},
  {type:'add',entity:{kind:'line',id:'s1',layerId:'0',start:{x:2,y:-2},end:{x:2,y:2}}},{type:'add',entity:{kind:'line',id:'s2',layerId:'0',start:{x:8,y:-2},end:{x:8,y:2}}}]);
 h.execute({type:'trim',targetId:'straight',boundaryIds:['s1','s2'],pick:{x:5,y:0},splitId:'straight-second'});
 h.execute([{type:'add',entity:{kind:'polyline',id:'arc',layerId:'0',closed:false,vertices:[{point:{x:5,y:20},bulge:Math.SQRT2-1,width:{start:2,end:4}},{point:{x:0,y:25},bulge:0}]}},
  {type:'add',entity:{kind:'line',id:'a1',layerId:'0',start:{x:5*Math.cos(a),y:20},end:{x:5*Math.cos(a),y:30}}},{type:'add',entity:{kind:'line',id:'a2',layerId:'0',start:{x:5*Math.cos(b),y:20},end:{x:5*Math.cos(b),y:30}}}]);
 h.execute({type:'trim',targetId:'arc',boundaryIds:['a1','a2'],pick:{x:5*Math.SQRT1_2,y:20+5*Math.SQRT1_2},splitId:'arc-second'});
 writeFileSync(join(dir,'m45-trim.dxf'),writeDxf(h.document).source);
});

test('Extend exports straight and curved width continuation and dormant facts',async()=>{
 const {History}=await import('./cad.ts');const h=new History();
 h.execute([{type:'add',entity:{kind:'polyline',id:'straight',layerId:'0',closed:false,vertices:[{point:{x:0,y:0},bulge:0,width:{start:2,end:6}},{point:{x:10,y:0},bulge:.5,width:{start:7,end:9}}]}},
  {type:'add',entity:{kind:'line',id:'s',layerId:'0',start:{x:15,y:-5},end:{x:15,y:5}}}]);h.execute({type:'extend',targetId:'straight',boundaryIds:['s'],endpoint:'end'});
 h.execute([{type:'add',entity:{kind:'polyline',id:'arc',layerId:'0',closed:false,vertices:[{point:{x:5,y:20},bulge:Math.SQRT2-1,width:{start:2,end:4}},{point:{x:0,y:25},bulge:0}]}},
  {type:'add',entity:{kind:'line',id:'a',layerId:'0',start:{x:-2.5,y:19},end:{x:-2.5,y:30}}}]);h.execute({type:'extend',targetId:'arc',boundaryIds:['a'],endpoint:'end'});
 writeFileSync(join(dir,'m46-extend.dxf'),writeDxf(h.document).source);
});

test('Offset exports editable mixed curve and propagated width channels',async()=>{
 const {History}=await import('./cad.ts');const h=new History(),q=Math.SQRT2-1;
 h.execute({type:'add',entity:{kind:'polyline',id:'source',layerId:'0',closed:false,vertices:[{point:{x:0,y:0},bulge:0,width:{start:2,end:4}},{point:{x:10,y:0},bulge:q,width:{start:6,end:8}},{point:{x:15,y:5},bulge:.5,width:{start:3,end:7}}]}});
 h.offsetEntity('source',2,{x:5,y:3},()=> 'offset',1);writeFileSync(join(dir,'m47-offset.dxf'),writeDxf(h.document).source);
 const through=new History();through.execute({type:'add',entity:h.document.entities.find(e=>e.id==='source')!});through.offsetEntityRequest('source',{kind:'through',point:{x:5,y:2}},()=> 'offset',{gapMode:1});writeFileSync(join(dir,'m48-through.dxf'),writeDxf(through.document).source);
});
