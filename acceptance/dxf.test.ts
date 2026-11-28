import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { History, createDocument } from '../src/cad.ts';
import { readDxf, writeDxf } from '../src/dxf.ts';

test('hand-authored DXF imports known geometry and closure', () => {
  const result = readDxf(readFileSync('acceptance/fixtures/known-geometry.dxf','utf8'));
  assert.equal(result.document.units, 'mm');
  const entities = result.document.entities;
  assert.equal(entities.length,3);
  assert.deepEqual(entities.map(e=>e.kind), ['line','circle','polyline']);
  assert.deepEqual(entities[0].kind === 'line' && [entities[0].start, entities[0].end], [{x:-10.5,y:2.25},{x:20,y:32.75}]);
  assert.deepEqual(entities[1].kind === 'circle' && [entities[1].center,entities[1].radius], [{x:5.5,y:-8.25},3.75]);
  assert.deepEqual(entities[2].kind === 'polyline' && [entities[2].vertices.map(v=>v.point),entities[2].closed], [[{x:0,y:0},{x:10,y:0},{x:10,y:5}],true]);
  assert.ok(entities[2].kind==='polyline' && entities[2].vertices.every(v=>v.bulge===0));
  assert.equal(result.document.layers.find(l=>l.id===entities[0].layerId)?.name,'Survey');
});

test('unsupported geometry is reported, malformed structure rejects', () => {
  const source = readFileSync('acceptance/fixtures/known-geometry.dxf','utf8');
  const unsupported = source.replace('0\nENDSEC\n0\nEOF', '0\nELLIPSE\n8\nSurvey\n10\n0\n20\n0\n11\n3\n21\n0\n40\n0.5\n41\n0\n42\n6.283185307179586\n0\nENDSEC\n0\nEOF');
  assert.match(readDxf(unsupported).warnings.join(' '), /ELLIPSE/);
  assert.throws(() => readDxf(source.replace('0\nENDTAB','0\nBROKEN')));
});

test('write external control fixture', () => {
  const h = new History(createDocument('External','mm'));
  h.execute({type:'put-layer',layer:{id:'survey',name:'Survey',color:'#00ff00',visible:false,locked:true}});
  h.execute({type:'put-layer',layer:{id:'active',name:'Active',color:'#ff0000',visible:true,locked:false}});
  h.execute({type:'activate-layer',id:'active'});
  h.execute({type:'add',entity:{id:'l',layerId:'active',kind:'line',start:{x:-10.5,y:2.25},end:{x:20,y:32.75}}});
  h.execute({type:'add',entity:{id:'c',layerId:'active',kind:'circle',center:{x:5.5,y:-8.25},radius:3.75}});
  const result = writeDxf(h.document);
  assert.match(result.warnings.join(' '), /IDs/);
  writeFileSync('verification/export-control.dxf',result.source);
});
