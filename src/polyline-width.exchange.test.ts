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
