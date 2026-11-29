import {test} from 'node:test';
import assert from 'node:assert/strict';
import {History} from './cad.ts';
import {createControlSpline,splineDomain,splinePoint} from './spline.ts';
import {polylineConversion} from './polyline-conversion.ts';

const p=(x:number,y:number)=>({x,y});
const quarter=()=>createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});
const distanceToSegment=(q:{x:number;y:number},a:{x:number;y:number},b:{x:number;y:number})=>{
  const dx=b.x-a.x,dy=b.y-a.y,t=Math.max(0,Math.min(1,((q.x-a.x)*dx+(q.y-a.y)*dy)/(dx*dx+dy*dy)));
  return Math.hypot(q.x-a.x-t*dx,q.y-a.y-t*dy);
};

const distanceToBulge=(q:{x:number;y:number},a:{x:number;y:number},b:{x:number;y:number},bulge:number)=>{
  if(!bulge)return distanceToSegment(q,a,b);
  const dx=b.x-a.x,dy=b.y-a.y,length=Math.hypot(dx,dy);
  const offset=length*(1-bulge*bulge)/(4*bulge);
  const center=p((a.x+b.x)/2-dy/length*offset,(a.y+b.y)/2+dx/length*offset);
  const radius=Math.hypot(a.x-center.x,a.y-center.y),start=Math.atan2(a.y-center.y,a.x-center.x);
  const angle=Math.atan2(q.y-center.y,q.x-center.x),turn=4*Math.atan(bulge),tau=2*Math.PI;
  const advance=turn>0?((angle-start)%tau+tau)%tau:((start-angle)%tau+tau)%tau;
  return advance<=Math.abs(turn)+1e-12?Math.abs(Math.hypot(q.x-center.x,q.y-center.y)-radius):Math.min(Math.hypot(q.x-a.x,q.y-a.y),Math.hypot(q.x-b.x,q.y-b.y));
};

test('line and arc conversions preserve exact endpoint and circular locus',()=>{
  const line=polylineConversion({kind:'line',start:p(0,0),end:p(10,3)},{mode:'line'});
  assert.equal(line.length,1);assert.deepEqual(line[0].vertices.map(v=>v.point),[p(0,0),p(10,3)]);
  const arc=polylineConversion({kind:'arc',center:p(0,0),radius:5,startAngle:0,sweepAngle:90},{mode:'arc'});
  assert.equal(arc.length,1);assert.equal(arc[0].closed,false);
  assert.ok(Math.abs(arc[0].vertices[0].bulge-(Math.SQRT2-1))<1e-12);
  assert.ok(Math.hypot(arc[0].vertices[0].point.x-5,arc[0].vertices[0].point.y)<1e-12);
  assert.ok(Math.hypot(arc[0].vertices.at(-1)!.point.x,arc[0].vertices.at(-1)!.point.y-5)<1e-12);
});

test('rational quarter line approximation covers the complete analytic arc',()=>{
  const result=polylineConversion(quarter(),{mode:'line',tolerance:.001});assert.equal(result.length,1);
  const vertices=result[0].vertices;assert.ok(vertices.length>2);assert.ok(vertices.every(v=>v.bulge===0));
  for(let i=0;i<=200;i++){
    const angle=Math.PI*i/400,q=p(Math.cos(angle),Math.sin(angle));
    const nearest=Math.min(...vertices.slice(1).map((v,j)=>distanceToSegment(q,vertices[j].point,v.point)));
    assert.ok(nearest<=.00101,`angle ${angle} error ${nearest}`);
  }
});

test('keep and replace conversions are one atomic History operation',()=>{
  const h=new History();h.execute({type:'add',entity:{...quarter(),id:'source',layerId:'0'}});
  h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
  assert.throws(()=>h.convertToPolyline('source',{mode:'line',precision:100,source:'replace'},()=>{throw Error('must not allocate')}));
  assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
  let n=0;const kept=h.convertToPolyline('source',{mode:'line',precision:10,source:'keep'},()=>`out-${++n}`);
  assert.equal(kept.changed,true);assert.equal(h.document.entities.length,2);assert.equal(h.document.entities[1].layerId,'0');h.undo();assert.deepEqual(h.document,before);
  const replaced=h.convertToPolyline('source',{mode:'line',precision:10,source:'replace'},()=>`out-${++n}`);
  assert.equal(replaced.changed,true);assert.equal(h.document.entities.length,1);assert.equal(h.document.entities[0].id,'source');assert.equal(h.document.entities[0].kind,'polyline');h.undo();assert.deepEqual(h.document,before);
});

test('disconnected full-knot spans become separate paths without an invented bridge',()=>{
  const spline=createControlSpline([p(0,0),p(1,1),p(2,0),p(10,0),p(11,1),p(12,0)],2,
    {knots:[0,0,0,.5,.5,.5,1,1,1]});
  const result=polylineConversion(spline,{mode:'line',tolerance:.01});assert.equal(result.length,2);
  assert.deepEqual(result[0].vertices[0].point,p(0,0));assert.deepEqual(result[0].vertices.at(-1)!.point,p(2,0));
  assert.deepEqual(result[1].vertices[0].point,p(10,0));assert.deepEqual(result[1].vertices.at(-1)!.point,p(12,0));
});

test('arc fitting is useful for a general inflected cubic and tighter line tolerance reduces error',()=>{
  const spline=createControlSpline([p(0,0),p(3,8),p(7,-8),p(10,0)],3);
  const arcs=polylineConversion(spline,{mode:'arc',tolerance:.01});assert.equal(arcs.length,1);
  assert.ok(arcs[0].vertices.some(v=>v.bulge!==0),'general cubic arc mode must produce real circular segments');
  const curved=arcs[0].vertices;const [from,to]=splineDomain(spline);
  for(let i=0;i<=500;i++){const q=splinePoint(spline,from+(to-from)*i/500);const error=Math.min(...curved.slice(1).map((v,j)=>distanceToBulge(q,curved[j].point,v.point,curved[j].bulge)));assert.ok(error<=.0101,`arc error ${error}`);}
  const errors=[];
  for(const tolerance of [.1,.01]){
    const paths=polylineConversion(spline,{mode:'line',tolerance});assert.equal(paths.length,1);const vertices=paths[0].vertices;
    const [a,b]=splineDomain(spline);let max=0;
    for(let i=0;i<=500;i++){
      const q=splinePoint(spline,a+(b-a)*i/500);
      max=Math.max(max,Math.min(...vertices.slice(1).map((v,j)=>distanceToSegment(q,vertices[j].point,v.point))));
    }
    assert.ok(max<=tolerance*1.01,`${max} exceeds ${tolerance}`);errors.push(max);
  }
  assert.ok(errors[1]<=errors[0]+1e-12);
});

test('coincident full-knot sides retain both spans without an artificial gap',()=>{
  const spline=createControlSpline([p(0,0),p(1,1),p(2,0),p(2,0),p(3,-1),p(4,0)],2,
    {knots:[0,0,0,.5,.5,.5,1,1,1]});
  const result=polylineConversion(spline,{mode:'line',tolerance:.01});assert.equal(result.length,1);
  assert.deepEqual(result[0].vertices[0].point,p(0,0));assert.deepEqual(result[0].vertices.at(-1)!.point,p(4,0));
  assert.ok(result[0].vertices.some(v=>Math.hypot(v.point.x-2,v.point.y)<1e-12));
});

test('degree-25 spline retains a complete finite path',()=>{
  const spline=createControlSpline(Array.from({length:26},(_,i)=>p(i,0)),25);
  const paths=polylineConversion(spline,{mode:'line',tolerance:.01});assert.equal(paths.length,1);
  const vertices=paths[0].vertices;assert.deepEqual(vertices[0].point,p(0,0));assert.deepEqual(vertices.at(-1)!.point,p(25,0));
  assert.ok(vertices.every(v=>Math.abs(v.point.y)<1e-12));
});

test('rational full circle converts to closed editable curved geometry',()=>{
  const w=Math.SQRT1_2;
  const spline=createControlSpline([p(1,0),p(1,1),p(0,1),p(-1,1),p(-1,0),p(-1,-1),p(0,-1),p(1,-1),p(1,0)],2,
    {form:'closed',weights:[1,w,1,w,1,w,1,w,1],knots:[0,0,0,.25,.25,.5,.5,.75,.75,1,1,1]});
  const paths=polylineConversion(spline,{mode:'arc',tolerance:.001});assert.equal(paths.length,1);const path=paths[0];assert.equal(path.closed,true);assert.ok(path.vertices.some(v=>v.bulge!==0));
  for(let i=0;i<200;i++){
    const angle=2*Math.PI*i/200,q=p(Math.cos(angle),Math.sin(angle));
    const distances=path.vertices.map((v,j)=>distanceToBulge(q,v.point,path.vertices[(j+1)%path.vertices.length].point,v.bulge));
    assert.ok(Math.min(...distances)<=.00101);
  }
});

test('split replacement rejects colliding IDs and commits both paths in one undo',()=>{
  const spline=createControlSpline([p(0,0),p(1,1),p(2,0),p(10,0),p(11,1),p(12,0)],2,{knots:[0,0,0,.5,.5,.5,1,1,1]});
  const h=new History();h.execute({type:'add',entity:{...spline,id:'source',layerId:'0'}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
  assert.throws(()=>h.convertToPolyline('source',{mode:'line',tolerance:.01,source:'replace'},()=> 'source'));
  assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
  let n=0;const result=h.convertToPolyline('source',{mode:'line',tolerance:.01,source:'replace'},()=>`part-${++n}`);
  assert.deepEqual(result.ids,['source','part-1']);assert.equal(h.document.entities.length,2);assert.ok(h.document.entities.every(e=>e.kind==='polyline'&&e.layerId==='0'));
  h.undo();assert.deepEqual(h.document,before);
});

test('locked and hidden source refuse conversion without allocation',()=>{
  for(const blocked of ['locked','hidden'] as const){
    const h=new History();h.execute({type:'add',entity:{...quarter(),id:'source',layerId:'0'}});
    h.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:blocked!=='hidden',locked:blocked==='locked'}});
    const before=h.document;let allocated=0;
    assert.throws(()=>h.convertToPolyline('source',{source:'keep'},()=>`out-${++allocated}`));
    assert.equal(allocated,0);assert.equal(h.document,before);
  }
});

test('precision endpoints accepted and invalid tolerances fail without mutation',()=>{
  const line={kind:'line' as const,start:p(0,0),end:p(10,0)};
  for(const precision of [0,99])assert.equal(polylineConversion(line,{precision}).length,1);
  const h=new History();h.execute({type:'add',entity:{...line,id:'source',layerId:'0'}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document;
  for(const tolerance of [0,-1,Infinity,NaN]){
    let allocations=0;assert.throws(()=>h.convertToPolyline('source',{tolerance,source:'keep'},()=>`id-${++allocations}`));
    assert.equal(allocations,0);assert.equal(h.document,before);assert.equal(h.canRedo,true);
  }
});

test('stationary reversal and open loop retain their covered source path',()=>{
  const cusp=createControlSpline([p(0,0),p(2,0),p(-1,0)],2);
  for(const mode of ['line','arc'] as const){
    const paths=polylineConversion(cusp,{mode,tolerance:.01});assert.equal(paths.length,1);
    assert.ok(paths[0].vertices.some(v=>Math.abs(v.point.x-.8)<1e-10&&Math.abs(v.point.y)<1e-10));
    assert.deepEqual(paths[0].vertices.at(-1)!.point,p(-1,0));
  }
  const loop=createControlSpline([p(0,0),p(4,4),p(-4,4),p(0,0)],3);
  const paths=polylineConversion(loop,{mode:'line',tolerance:.01});assert.equal(paths.length,1);
  const vertices=paths[0].vertices;assert.deepEqual(vertices[0].point,p(0,0));assert.deepEqual(vertices.at(-1)!.point,p(0,0));
  for(let i=0;i<=300;i++){
    const q=splinePoint(loop,i/300);const error=Math.min(...vertices.slice(1).map((v,j)=>distanceToSegment(q,vertices[j].point,v.point)));
    assert.ok(error<=.0101,`loop error ${error}`);
  }
});

test('prepared conversion snapshots options and rejects stale History without allocating',()=>{
  const history=new History();history.execute({type:'add',entity:{...quarter(),id:'source',layerId:'0'}});
  const request:{mode:'line'|'arc';tolerance:number;source:'keep'|'replace'}={mode:'line',tolerance:.01,source:'keep'};
  const prepared=history.preparePolylineConversion('source',request);
  request.mode='arc';request.source='replace';
  const original=history.document;
  assert.equal(history.execute({type:'rename',name:original.name}),false);
  const result=prepared.commit(()=> 'kept');assert.deepEqual(result.ids,['kept']);
  const output=history.document.entities.find(e=>e.id==='kept');assert.equal(output?.kind,'polyline');
  if(output?.kind==='polyline')assert.ok(output.vertices.every(v=>v.bulge===0));
  history.undo();const again=history.preparePolylineConversion('source',request);
  history.execute({type:'rename',name:'Changed'});history.undo();const before=history.document,revision=history.revision;let count=0;
  assert.throws(()=>again.commit(()=>`id-${++count}`),/changed|preview/i);assert.equal(count,0);assert.equal(history.document,before);assert.equal(history.revision,revision);assert.equal(history.canRedo,true);
  const locked=history.preparePolylineConversion('source',request);
  history.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:true}});
  const lockedDocument=history.document;assert.throws(()=>locked.commit(()=>`id-${++count}`),/changed|preview/i);assert.equal(count,0);assert.equal(history.document,lockedDocument);
});

test('periodic discontinuity stitches the true seam and leaves the break open',async()=>{
  const {splineJet}=await import('./spline.ts');
  const spline=createControlSpline([p(0,0),p(2,0),p(2,2),p(0,2),p(-1,1)],2,
    {form:'periodic',knots:[0,1,1,1,2,3]});
  const left=splineJet(spline,1,'left').point,right=splineJet(spline,1,'right').point,seam=splineJet(spline,0,'right').point;
  assert.ok(Math.hypot(left.x-right.x,left.y-right.y)>1);
  for(const mode of ['line','arc'] as const){
    const result=polylineConversion(spline,{mode,tolerance:.02});assert.equal(result.length,1);const path=result[0];assert.equal(path.closed,false);
    assert.ok(Math.hypot(path.vertices[0].point.x-right.x,path.vertices[0].point.y-right.y)<1e-10);
    assert.ok(Math.hypot(path.vertices.at(-1)!.point.x-left.x,path.vertices.at(-1)!.point.y-left.y)<1e-10);
    assert.ok(path.vertices.some(v=>Math.hypot(v.point.x-seam.x,v.point.y-seam.y)<1e-10));
  }
});

test('isolated constant span refuses atomically while connected constant span is retained',()=>{
  const isolated=createControlSpline([p(100,100),p(100,100),p(0,0),p(1,0)],1,
    {knots:[0,0,.5,.5,1,1]});
  const history=new History();history.execute({type:'add',entity:{...isolated,id:'source',layerId:'0'}});
  history.execute({type:'rename',name:'Changed'});history.undo();const before=history.document,revision=history.revision;let count=0;
  assert.throws(()=>history.convertToPolyline('source',{mode:'line',tolerance:.01,source:'replace'},()=>`id-${++count}`),/constant|point|represent|precision/i);
  assert.equal(count,0);assert.equal(history.document,before);assert.equal(history.revision,revision);assert.equal(history.canRedo,true);
  const connected=createControlSpline([p(0,0),p(0,0),p(1,0)],1,{knots:[0,0,.5,1,1]});
  const result=polylineConversion(connected,{mode:'line',tolerance:.01});assert.equal(result.length,1);
  assert.deepEqual(result[0].vertices[0].point,p(0,0));assert.deepEqual(result[0].vertices.at(-1)!.point,p(1,0));
  const periodic=createControlSpline([p(0,0),p(1,0),p(0,0)],1,{form:'periodic',knots:[0,1,2,3]});
  const cyclic=polylineConversion(periodic,{mode:'line',tolerance:.01});assert.equal(cyclic.length,1);assert.equal(cyclic[0].closed,true);
  assert.ok(cyclic[0].vertices.some(v=>v.point.x===0&&v.point.y===0));assert.ok(cyclic[0].vertices.some(v=>v.point.x===1&&v.point.y===0));
});
