import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDocument, serializeDocument } from '../src/cad.ts';
const source=readFileSync('acceptance/fixtures/m1-v1.cadstudio','utf8');
test('actual M1 v1 file migrates rectangle preserving geometry, IDs, layers and units',()=>{
 const d=parseDocument(source);
 assert.equal(d.version,20); assert.equal(d.units,'in'); assert.equal(d.activeLayerId,'survey');
 assert.deepEqual(d.layers[1],{id:'survey',name:'Survey',color:'#12ab34',visible:true,locked:false});
 assert.deepEqual(d.entities,[
  {id:'rect-1',layerId:'survey',kind:'polyline',closed:true,vertices:[{x:-2.5,y:1.25},{x:4.75,y:1.25},{x:4.75,y:3.5},{x:-2.5,y:3.5}].map(point=>({point,bulge:0}))},
  {id:'line-1',layerId:'survey',kind:'line',start:{x:-8,y:0},end:{x:9.5,y:12}},
  {id:'circle-1',layerId:'survey',kind:'circle',center:{x:3,y:-6},radius:1.5}
 ]);
 assert.deepEqual(parseDocument(serializeDocument(d)),d);
});
test('v1 rejects future arc and v2 rejects unknown fields and legacy rectangles',()=>{
 const v1=JSON.parse(source);
 v1.entities.push({id:'a',layerId:'survey',kind:'arc',center:{x:0,y:0},radius:10,startAngle:350,sweepAngle:40});
 assert.throws(()=>parseDocument(JSON.stringify(v1)));
 const v2={...JSON.parse(serializeDocument(parseDocument(source))),version:2};
 assert.throws(()=>parseDocument(JSON.stringify({...v2,unknown:'important data'})));
 assert.throws(()=>parseDocument(JSON.stringify({...v2,entities:[JSON.parse(source).entities[0]]})));
});
test('genuine M41 v17 widths and block instance remain native facts',()=>{
 const source=readFileSync('acceptance/fixtures/m41-produced-v17.cadstudio','utf8');
 const d=parseDocument(source);assert.equal(d.version,20);
 const tapered=d.entities.find(e=>e.id==='taper');assert.equal(tapered?.kind,'polyline');
 if(tapered?.kind!=='polyline')throw new Error('Expected tapered polyline');
 assert.deepEqual(tapered.vertices[0].width,{start:2,end:6});
 assert.deepEqual(tapered.vertices[1],{point:{x:10,y:0},bulge:2,width:{start:4,end:8}});
 assert.equal(d.blocks.length,1);const instance=d.entities.find(e=>e.id==='instance');
 assert.equal(instance?.kind,'insert');if(instance?.kind==='insert')assert.equal(instance.blockId,'width-block');
 assert.deepEqual(parseDocument(serializeDocument(d)),d);
});

test('genuine v18 spline producer fixture retains control, fit and exchange facts',()=>{
 const source=JSON.parse(readFileSync('acceptance/fixtures/m51-produced-v18.cadstudio','utf8'));
 const drawing=parseDocument(JSON.stringify(source));
 assert.equal(drawing.version,20);assert.equal(drawing.units,'in');assert.equal(drawing.entities.length,4);
 assert.deepEqual(drawing.layers,source.layers);assert.deepEqual(drawing.entities,source.entities);
 const rational=drawing.entities.find(e=>e.id==='rational');assert.ok(rational?.kind==='spline');assert.equal(rational.degree,4);
 const periodic=drawing.entities.find(e=>e.id==='periodic');assert.ok(periodic?.kind==='spline');assert.equal(periodic.form,'periodic');assert.deepEqual(periodic.weights,[1,2,1,.5]);
 const fit=drawing.entities.find(e=>e.id==='fit');assert.ok(fit?.kind==='spline');assert.equal(fit.fit?.tolerance,.2);assert.equal(fit.fit?.parameterization,'uniform');
 const exchange=drawing.entities.find(e=>e.id==='exchange');assert.ok(exchange?.kind==='spline');assert.equal(exchange.exchange?.normalZ,-1);assert.equal(exchange.exchange?.fitPoints.length,3);
 assert.deepEqual(parseDocument(serializeDocument(drawing)),drawing);
});
