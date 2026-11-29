import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createControlSpline, splinePoint, splineDomain } from './spline.ts';
import { checkSplineFit, createFitSpline } from './spline-fit.ts';
const p=(x:number,y:number)=>({x,y});

test('rational quadratic quarter circle has independently known locus',()=>{
 const s=createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1],knots:[0,0,0,1,1,1]});
 assert.deepEqual(splineDomain(s),[0,1]);
 for(const t of [0,.125,.25,.5,.75,.875,1]){const q=splinePoint(s,t);assert.ok(Math.abs(q.x*q.x+q.y*q.y-1)<1e-14);}
 const mid=splinePoint(s,.5);assert.ok(Math.abs(mid.x-Math.SQRT1_2)<1e-14);assert.ok(Math.abs(mid.y-Math.SQRT1_2)<1e-14);
});

test('fit validation cannot hide Y residual in large translated X uncertainty',()=>{
 const x=1e16;const control=[p(x,1),p(x+2,1),p(x+8,1),p(x+10,1)];
 const curve=createControlSpline(control,3);const fit={points:[p(x,0),p(x+10,0)],parameterization:'uniform' as const,tolerance:0};
 assert.throws(()=>checkSplineFit({...curve,fit}),/fit|toler|represent|precision/i);
 const valid={...curve,fit:{...fit,points:[p(x,1),p(x+10,1)]}};assert.doesNotThrow(()=>checkSplineFit(valid));
});

test('two-point cubic fit retains authored data and exact endpoints',()=>{
 const fit={points:[p(0,0),p(10,0)],parameterization:'uniform' as const,tolerance:0};const s=createFitSpline(fit);
 assert.deepEqual(s.fit,{...fit,sites:[0,1]});assert.equal(s.degree,3);const [a,b]=splineDomain(s);assert.deepEqual(splinePoint(s,a),fit.points[0]);assert.deepEqual(splinePoint(s,b),fit.points[1]);
});

test('positive fit tolerance permits bounded shape change while endpoints and fit facts remain',()=>{
 const points=[p(0,0),p(1,.1),p(2,0),p(3,-.1),p(4,0)];
 for(const parameterization of ['uniform','chord','centripetal'] as const){
  const fit={points,parameterization,tolerance:.2};const approximate=createFitSpline(fit);const exact=createFitSpline({...fit,tolerance:0});
  assert.deepEqual(approximate.fit,{...fit,sites:[0,.25,.5,.75,1]});const [a,b]=splineDomain(approximate);assert.deepEqual(splinePoint(approximate,a),points[0]);assert.deepEqual(splinePoint(approximate,b),points.at(-1));
  assert.ok(Math.abs(splinePoint(approximate,(a+b)/4).y-splinePoint(exact,(a+b)/4).y)>1e-4);
  assert.doesNotThrow(()=>checkSplineFit(approximate));
 }
});

test('native admission rejects malformed and contradictory spline data atomically',async()=>{
 const {History,parseDocument,serializeDocument}=await import('./cad.ts');
 const h=new History();h.execute({type:'rename',name:'changed'});h.undo();const before=h.document,revision=h.revision;
 const valid=createControlSpline([p(0,0),p(1,1),p(2,0)],2);
 for(const invalid of [{...valid,knots:[0,0,0,1,1]}, {...valid,knots:[0,0,0,1,.5,1]}, {...valid,weights:[1,0,1]}, {...valid,weights:[1,1]}, {...valid,fit:{points:[p(0,2),p(2,2)],parameterization:'uniform',tolerance:0}}]){
  assert.throws(()=>h.execute({type:'add',entity:{...invalid,id:'bad',layerId:'0'}} as never));assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
  const native=JSON.parse(serializeDocument(before));native.entities=[{...invalid,id:'bad',layerId:'0'}];assert.throws(()=>parseDocument(JSON.stringify(native)));
 }
 h.execute({type:'add',entity:{...valid,id:'valid',layerId:'0'}});assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
});

test('crossing selection keeps component precision independent under X translation',async()=>{
 const {History}=await import('./cad.ts');const {selectInRegion}=await import('./selection.ts');
 for(const base of [0,1e16]){
  const shape=createControlSpline([p(base,0),p(base+2,1),p(base+8,1),p(base+10,0)],3);const h=new History();
  h.execute({type:'add',entity:{...shape,id:'s',layerId:'0'}});
  assert.ok(Math.abs(splinePoint(shape,.5).y-.75)<1e-14);
  assert.deepEqual(selectInRegion(h.document,p(base+4,.05),p(base+6,.1),'crossing'),[]);
  assert.deepEqual(selectInRegion(h.document,p(base+4,.7),p(base+6,.8),'crossing'),['s']);
 }
});

test('rational spline transforms, nested projection, snapping and window selection preserve geometry',async()=>{
 const {History,snapCandidates}=await import('./cad.ts');const {selectInRegion}=await import('./selection.ts');const {projectedEntities}=await import('./blocks.ts');
 const shape=createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});const h=new History();h.execute({type:'add',entity:{...shape,id:'s',layerId:'0'}});const original=h.document;
 const snaps=snapCandidates(h.document.entities[0] as never);assert.equal(snaps.filter(s=>s.mode==='endpoint').length,2);const mid=snaps.find(s=>s.mode==='midpoint')!;assert.ok(Math.abs(mid.point.x-Math.SQRT1_2)<1e-14);assert.ok(Math.abs(mid.point.y-Math.SQRT1_2)<1e-14);
 assert.deepEqual(selectInRegion(h.document,p(-.1,-.1),p(1.1,1.1),'window'),['s']);assert.deepEqual(selectInRegion(h.document,p(0,0),p(.5,.5),'window'),[]);
 h.execute({type:'rotate',ids:['s'],base:p(0,0),angle:90});h.execute({type:'scale',ids:['s'],base:p(0,0),factor:2});h.execute({type:'mirror',copies:[{id:'s',newId:'m'}],axisStart:p(0,-1),axisEnd:p(0,1)});
 const m=h.document.entities.find(e=>e.id==='m');assert.ok(m?.kind==='spline');assert.deepEqual(m.weights,shape.weights);assert.deepEqual(m.knots,shape.knots);const point=splinePoint(m,.5);assert.ok(Math.abs(point.x-Math.SQRT2)<1e-12&&Math.abs(point.y-Math.SQRT2)<1e-12);
 h.undo();h.undo();h.undo();assert.deepEqual(h.document,original);
 h.execute({type:'define-block',blockId:'inner',name:'Inner',basePoint:p(0,0),sourceIds:['s']});h.execute({type:'add',entity:{kind:'insert',id:'inner-ref',blockId:'inner',position:p(1,0),rotation:0,scale:1,handedness:1,layerId:'0'}});
 h.execute({type:'define-block',blockId:'outer',name:'Outer',basePoint:p(0,0),sourceIds:['inner-ref']});h.execute({type:'add',entity:{kind:'insert',id:'outer-ref',blockId:'outer',position:p(10,20),rotation:90,scale:2,handedness:1,layerId:'0'}});
 const leaf=projectedEntities(h.document).find(g=>g.owner.id==='outer-ref')!.members[0].entity;assert.equal(leaf.kind,'spline');if(leaf.kind!=='spline')throw Error('expected spline');assert.deepEqual(leaf.weights,shape.weights);assert.deepEqual(leaf.knots,shape.knots);const q=splinePoint(leaf,.5);assert.ok(Math.abs(q.x-(10-Math.SQRT2))<1e-12&&Math.abs(q.y-(22+Math.SQRT2))<1e-12);
});
