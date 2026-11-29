import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {readDxf,writeDxf} from './dxf.ts';
import {splinePoint,createControlSpline} from './spline.ts';
import {History} from './cad.ts';
const dir=resolve(process.env.CAD_OUTPUT_DIR ?? '');
if(!process.env.CAD_OUTPUT_DIR || dir===process.cwd() || dir.startsWith(process.cwd()+'/'))throw new Error('External CAD_OUTPUT_DIR with independent spline DXF required.');
const p=(x:number,y:number)=>({x,y});
test('independent rational DXF retains controls and exchange fit facts without inventing authored method',()=>{
 const r=readDxf(readFileSync(join(dir,'m49-independent.dxf'),'utf8'));const s=r.document.entities.find(e=>e.kind==='spline');assert.ok(s);assert.equal(s.degree,2);assert.deepEqual(s.knots,[0,0,0,1,1,1]);assert.deepEqual(s.weights,[1,Math.SQRT1_2,1]);assert.equal(s.fit,undefined);assert.equal(s.exchange?.fitPoints.length,3);const q=splinePoint(s,.5);assert.ok(Math.abs(q.x-Math.SQRT1_2)<1e-14);assert.ok(Math.abs(q.y-Math.SQRT1_2)<1e-14);
});
test('exports rational and repeated-knot control facts for independent consumer',()=>{
 const h=new History();const q=createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1],knots:[0,0,0,1,1,1]});
 const repeated=createControlSpline([p(0,0),p(1,2),p(2,0),p(3,2),p(4,0)],2,{knots:[0,0,0,.25,.25,1,1,1]});
 for(const [id,shape] of [['quarter',q],['repeated',repeated]] as const)h.execute({type:'add',entity:{...shape,id,layerId:'0'}});
 writeFileSync(join(dir,'m49-export.dxf'),writeDxf(h.document).source);
});
test('fit-only conversion and nonplanar omission are explicitly reported',()=>{
 const fit=readDxf(readFileSync(join(dir,'m49-fit-only.dxf'),'utf8'));
 assert.equal(fit.document.entities.filter(e=>e.kind==='spline').length,1);assert.ok(fit.warnings.some(w=>/fit.only.*construct/i.test(w)));
 const unsupported=readDxf(readFileSync(join(dir,'m49-nonplanar.dxf'),'utf8'));
 assert.deepEqual(unsupported.document.entities.map(e=>e.kind),['line']);assert.ok(unsupported.warnings.some(w=>/spline/i.test(w)));
});
test('exports weighted compact periodic frames as expanded DXF',()=>{
 const h=new History();
 for(const [id,points,knots] of [
  ['periodic',[p(0,0),p(3,0),p(3,2),p(0,2)],[0,1,2,3,4]],
  ['nonuniform',[p(0,0),p(-3,0),p(-3,2),p(0,2)],[0,1,3,4,6]],
 ] as const){const shape=createControlSpline(points,3,{form:'periodic',knots,weights:[1,2,1,.5]});h.execute({type:'add',entity:{...shape,id,layerId:'0'}});}
 writeFileSync(join(dir,'m49-periodic.dxf'),writeDxf(h.document).source);
});
