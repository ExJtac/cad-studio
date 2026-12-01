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
test('planar normal signs preserve WCS controls; tilted normal is reported alongside valid sibling',()=>{
 const source=readFileSync(join(dir,'m49-independent.dxf'),'utf8');
 for(const z of [1,-1]){const raw=source.replace(/(\r?\n)AcDbSpline(\r?\n)/,(_,a,b)=>`${a}AcDbSpline${b}210${b}0${b}220${b}0${b}230${b}${z}${b}`);const r=readDxf(raw);const s=r.document.entities.find(e=>e.kind==='spline');assert.ok(s);assert.deepEqual(s.controlPoints,[p(1,0),p(1,1),p(0,1)]);assert.equal(s.exchange?.normalZ,z);}
 const tilted=source.replace(/(\r?\n)AcDbSpline(\r?\n)/,(_,a,b)=>`${a}AcDbSpline${b}210${b}1${b}220${b}0${b}230${b}0${b}`);const omitted=readDxf(tilted);assert.deepEqual(omitted.document.entities.map(e=>e.kind),['line']);assert.ok(omitted.warnings.some(w=>/normal/i.test(w)));
});
test('unrepresentable periodic extension reports omission and retains exchangeable sibling',()=>{
 const h=new History();const points=[p(0,0),p(3,0),p(1,2)];const extreme=createControlSpline(points,2,{form:'periodic',knots:[-1e308,-1,1,1e308]});const valid=createControlSpline(points,2,{form:'periodic'});
 h.execute({type:'add-many',entities:[{...extreme,id:'extreme',layerId:'0'},{...valid,id:'valid',layerId:'0'}]});const out=writeDxf(h.document);assert.ok(out.warnings.some(w=>/extension knots/i.test(w)));assert.equal(h.document.entities.length,2);const round=readDxf(out.source);assert.equal(round.document.entities.length,1);assert.equal(round.document.entities[0].kind,'spline');
});
test('edited rational spline exports its preserved quarter-circle locus',()=>{
 const h=new History();const shape=createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});
 h.execute({type:'add',entity:{...shape,id:'edited',layerId:'0'}});h.editSpline('edited',{kind:'insert-knot',parameter:.5});h.editSpline('edited',{kind:'elevate',degree:4});
 writeFileSync(join(dir,'m50-edited.dxf'),writeDxf(h.document).source);
});
test('edited fit kink exports resolved geometry while reporting native metadata loss',async()=>{
 const {createFitSpline}=await import('./spline-fit.ts');const h=new History();
 const shape=createFitSpline({points:[p(0,0),p(2,1),p(4,-1),p(6,0)],parameterization:'uniform',tolerance:0});
 h.execute({type:'add',entity:{...shape,id:'fit',layerId:'0'}});h.editSpline('fit',{kind:'kink-fit',index:2});h.editSpline('fit',{kind:'move-fit',index:2,point:p(2,3)});
 const output=writeDxf(h.document);assert.ok(output.warnings.some(w=>/omits native fit kink/i.test(w)));
 writeFileSync(join(dir,'m51-edited.dxf'),output.source);
});
test('converted rational spline exports editable bulged polylines',async()=>{
 const h=new History();const shape=createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});
 h.execute({type:'add',entity:{...shape,id:'source',layerId:'0'}});h.convertToPolyline('source',{mode:'arc',tolerance:.001,source:'replace'},()=> 'unused');
 const result=h.document.entities[0];assert.equal(result.kind,'polyline');if(result.kind!=='polyline')throw Error('Expected polyline');assert.ok(result.vertices.some(v=>v.bulge!==0));
 writeFileSync(join(dir,'m52-converted.dxf'),writeDxf(h.document).source);
});
test('periodic and exact-clamped control forms export independently comparable curves',()=>{
 const h=new History();const shape=createControlSpline([p(0,0),p(3,0),p(3,2),p(0,2)],3,{form:'periodic',knots:[0,1,3,4,6],weights:[1,2,1,.5]});
 h.execute({type:'add-many',entities:[{...shape,id:'periodic',layerId:'0'},{...shape,id:'clamped',layerId:'0'}]});h.editSpline('clamped',{kind:'nonperiodic-control'});
 writeFileSync(join(dir,'m53-forms.dxf'),writeDxf(h.document).source);
});
test('spline Break exports retained rational pieces in original parameter domain',()=>{
 const h=new History();const shape=createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});
 h.execute({type:'add-many',entities:[{...shape,id:'original',layerId:'0'},{...shape,id:'source',layerId:'0'}]});
 h.breakEntity('source',splinePoint(shape,.25),splinePoint(shape,.75),()=> 'piece');
 writeFileSync(join(dir,'m54-break.dxf'),writeDxf(h.document).source);
});
test('mixed spline and ellipse source Join export editable native DXF geometry',()=>{
 const h=new History();const q=createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});
 h.execute({type:'add-many',entities:[{...q,id:'s',layerId:'0'},{kind:'line',id:'line',layerId:'0',start:p(0,1),end:p(-1,1)},
  {kind:'ellipse',id:'ellipse',layerId:'0',center:p(20,0),majorAxis:p(4,0),ratio:.5,startParameter:0,sweepParameter:Math.PI/2},
  {kind:'ellipse',id:'other',layerId:'0',center:p(20,0),majorAxis:p(-4,0),ratio:.5,startParameter:0,sweepParameter:Math.PI/2}]});
 h.joinEntities('s',['line']);h.joinEntities('ellipse',['other']);writeFileSync(join(dir,'m55-joined.dxf'),writeDxf(h.document).source);
});
test('ellipse Break exports genuine retained ELLIPSE intervals',()=>{
 const h=new History();const shape={kind:'ellipse' as const,center:p(0,0),majorAxis:p(4,0),ratio:.5,startParameter:0,sweepParameter:Math.PI/2};
 h.execute({type:'add',entity:{...shape,id:'source',layerId:'0'}});
 h.breakEntity('source',p(4*Math.cos(Math.PI/6),2*Math.sin(Math.PI/6)),p(4*Math.cos(Math.PI/3),2*Math.sin(Math.PI/3)),()=> 'second');
 writeFileSync(join(dir,'m56-break.dxf'),writeDxf(h.document).source);
});
test('wrapped ellipse Trim exports its analytic retained interval',()=>{
 const h=new History();const shape={kind:'ellipse' as const,center:p(0,0),majorAxis:p(4,0),ratio:.5,startParameter:0,sweepParameter:2*Math.PI};
 h.execute({type:'add-many',entities:[{...shape,id:'target',layerId:'0'},{...shape,center:p(4,0),id:'cut',layerId:'0'}]});
 h.execute({type:'trim',targetId:'target',boundaryIds:['cut'],pick:p(4,0)});
 writeFileSync(join(dir,'m57-trim.dxf'),writeDxf(h.document).source);
});
test('spline Trim and tangent Extend export original-space rational intervals',()=>{
 const shape=createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});
 const h=new History();h.execute({type:'add-many',entities:[{...shape,id:'original',layerId:'0'},{...shape,id:'trim',layerId:'0'},{...shape,id:'extend',layerId:'0'},{kind:'line',id:'a',layerId:'0',start:p(.5,0),end:p(.5,2)},{kind:'line',id:'b',layerId:'0',start:p(Math.sqrt(3)/2,0),end:p(Math.sqrt(3)/2,2)},{kind:'line',id:'c',layerId:'0',start:p(-1,0),end:p(-1,2)}]});
 h.execute({type:'trim',targetId:'trim',boundaryIds:['a','b'],pick:p(Math.SQRT1_2,Math.SQRT1_2),splitId:'piece'});h.execute({type:'extend',targetId:'extend',boundaryIds:['c'],endpoint:'end'});h.execute({type:'delete',ids:['a','b','c']});
 writeFileSync(join(dir,'m58-trim-extend.dxf'),writeDxf(h.document).source);
});
test('spline pair Trim and Extend export original-space rational intervals',()=>{
 const shape=createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});const segment=(a:{x:number;y:number},b:{x:number;y:number})=>createControlSpline([a,b],1);
 const h=new History();h.execute({type:'add-many',entities:[{...shape,id:'original',layerId:'0'},{...shape,id:'trim',layerId:'0'},{...shape,id:'extend',layerId:'0'},{...segment(p(.5,0),p(.5,2)),id:'a',layerId:'0'},{...segment(p(Math.sqrt(3)/2,0),p(Math.sqrt(3)/2,2)),id:'b',layerId:'0'},{...segment(p(-1,0),p(-1,2)),id:'c',layerId:'0'}]});
 h.execute({type:'trim',targetId:'trim',boundaryIds:['a','b'],pick:p(Math.SQRT1_2,Math.SQRT1_2),splitId:'piece'});h.execute({type:'extend',targetId:'extend',boundaryIds:['c'],endpoint:'end'});h.execute({type:'delete',ids:['a','b','c']});
 writeFileSync(join(dir,'m59-pair.dxf'),writeDxf(h.document).source);
});
