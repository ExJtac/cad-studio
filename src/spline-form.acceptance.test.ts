import {test} from 'node:test';
import assert from 'node:assert/strict';
import {History,parseDocument,serializeDocument} from './cad.ts';
import {createControlSpline,splineDomain,splineJet,splinePoint} from './spline.ts';
const p=(x:number,y:number)=>({x,y});

test('periodic to nonperiodic preserves the whole weighted curve and History',()=>{
  const source=createControlSpline([p(0,0),p(3,0),p(3,2),p(0,2)],3,
    {form:'periodic',knots:[0,1,3,4,6],weights:[1,2,1,.5]});
  const history=new History();history.execute({type:'add',entity:{...source,id:'s',layerId:'0'}});const before=history.document;
  history.editSpline('s',{kind:'nonperiodic-control'});const result=history.document.entities[0];
  assert.equal(result.kind,'spline');if(result.kind!=='spline')throw Error('Expected spline');
  assert.equal(result.form,'closed');assert.equal(result.degree,source.degree);assert.equal(result.fit,undefined);
  assert.deepEqual(splineDomain(result),splineDomain(source));const [a,b]=splineDomain(source);
  for(const t of [0,.05,.2,.4,.6,.8,.95,1]){
    const u=a+(b-a)*t,x=splinePoint(source,u),y=splinePoint(result,u);
    assert.ok(Math.hypot(x.x-y.x,x.y-y.y)<1e-10);
  }
  for(const [u,side] of [[a,'right'],[b,'left']] as const){
    const x=splineJet(source,u,side),y=splineJet(result,u,side);
    for(const field of ['point','first','second'] as const)assert.ok(Math.hypot(x[field].x-y[field].x,x[field].y-y[field].y)<1e-9);
  }
  assert.deepEqual(parseDocument(serializeDocument(history.document)),history.document);
  history.undo();assert.deepEqual(history.document,before);
});

test('periodic Close retains control facts and requires only degree-appropriate seam continuity',()=>{
  for(const degree of [1,2,3]){
    const source=createControlSpline([p(0,0),p(3,0),p(3,2),p(0,2)],degree,{weights:[1,2,1,.5]});
    const history=new History();history.execute({type:'add',entity:{...source,id:'s',layerId:'0'}});const before=history.document;
    history.editSpline('s',{kind:'close-control',form:'periodic'});const closed=history.document.entities[0];
    assert.equal(closed.kind,'spline');if(closed.kind!=='spline')throw Error('Expected spline');
    assert.equal(closed.form,'periodic');assert.equal(closed.degree,degree);assert.deepEqual(closed.controlPoints,source.controlPoints);assert.deepEqual(closed.weights,source.weights);assert.equal(closed.fit,undefined);
    const [a,b]=splineDomain(closed),first=splineJet(closed,a,'right'),last=splineJet(closed,b,'left');
    for(const field of ['point',...(degree>=2?['first']:[]),...(degree>=3?['second']:[])] as ('point'|'first'|'second')[])
      assert.ok(Math.hypot(first[field].x-last[field].x,first[field].y-last[field].y)<1e-9);
    history.undo();assert.deepEqual(history.document,before);
  }
});

test('Open retains exact original prefix, including explicit end, with no implicit fit',()=>{
  const source=createControlSpline([p(0,0),p(3,0),p(3,2),p(0,2)],3,
    {form:'periodic',knots:[0,1,3,4,6],weights:[1,2,1,.5]});
  for(const end of [undefined,2.5]){
    const history=new History();history.execute({type:'add',entity:{...source,id:'s',layerId:'0'}});const before=history.document;
    history.editSpline('s',{kind:'open-control',...(end===undefined?{}:{end})});const opened=history.document.entities[0];
    assert.equal(opened.kind,'spline');if(opened.kind!=='spline')throw Error('Expected spline');
    assert.equal(opened.form,'open');assert.equal(opened.fit,undefined);assert.equal(opened.degree,3);
    const [start,last]=splineDomain(opened);assert.equal(start,0);assert.equal(last,end??4);
    for(let i=0;i<=40;i++){const u=start+(last-start)*i/40,a=splinePoint(source,u),b=splinePoint(opened,u);assert.ok(Math.hypot(a.x-b.x,a.y-b.y)<1e-9);}
    history.undo();assert.deepEqual(history.document,before);
  }
});

test('invalid or blocked form edits and no-op preserve document and redo',()=>{
  for(const blocked of ['none','locked','hidden'] as const){
    const history=new History();const source=createControlSpline([p(0,0),p(2,1),p(3,0)],2);
    history.execute({type:'add',entity:{...source,id:'s',layerId:'0'}});
    if(blocked!=='none')history.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:blocked!=='hidden',locked:blocked==='locked'}});
    history.execute({type:'rename',name:'Changed'});history.undo();const before=history.document,revision=history.revision;
    if(blocked==='none'){
      assert.equal(history.editSpline('s',{kind:'open-control'}).changed,false);
      assert.throws(()=>history.editSpline('s',{kind:'close-control',form:'invalid'} as never),/periodic|closure/i);
    }else assert.throws(()=>history.editSpline('s',{kind:'close-control',form:'periodic'}));
    assert.equal(history.document,before);assert.equal(history.revision,revision);assert.equal(history.canRedo,true);
  }
});

test('exact clamp retains imported exchange facts; shape-changing close clears stale fit facts',()=>{
  const source=createControlSpline([p(0,0),p(3,0),p(3,2),p(0,2)],3,{form:'periodic',weights:[1,2,1,.5]});
  const exchange={fitPoints:[p(0,0),p(1,1)],normalZ:-1 as const,fitTolerance:.1,knotTolerance:.001};
  const history=new History();history.execute({type:'add',entity:{...source,id:'s',layerId:'0',exchange}});const before=history.document;
  const clamped=history.editSpline('s',{kind:'nonperiodic-control'});assert.equal(clamped.removedFitData,false);
  const result=history.document.entities[0];assert.ok(result.kind==='spline');assert.deepEqual(result.exchange,exchange);
  history.undo();assert.deepEqual(history.document,before);
  const opened=history.editSpline('s',{kind:'open-control'});assert.equal(opened.removedFitData,true);
  const open=history.document.entities[0];assert.ok(open.kind==='spline');assert.equal(open.exchange?.normalZ,-1);assert.equal(open.exchange?.fitPoints.length,0);
});

test('degree-25 weighted control closure and exact clamp remain usable',()=>{
  const points=Array.from({length:26},(_,i)=>p(i,Math.sin(i*.3)*3));
  const weights=points.map((_,i)=>1+(i%3)*.25);
  const source=createControlSpline(points,25,{weights});const history=new History();
  history.execute({type:'add',entity:{...source,id:'s',layerId:'0'}});history.editSpline('s',{kind:'close-control',form:'periodic'});
  const periodic=history.document.entities[0];assert.equal(periodic.kind,'spline');if(periodic.kind!=='spline')throw Error('Expected spline');
  assert.deepEqual(periodic.controlPoints,points);assert.deepEqual(periodic.weights,weights);const [a,b]=splineDomain(periodic);
  const expected=[0,.2,.4,.6,.8,1].map(t=>splinePoint(periodic,a+(b-a)*t));history.editSpline('s',{kind:'nonperiodic-control'});
  const closed=history.document.entities[0];assert.equal(closed.kind,'spline');if(closed.kind!=='spline')throw Error('Expected spline');
  assert.equal(closed.degree,25);for(const [i,t] of [0,.2,.4,.6,.8,1].entries()){const q=splinePoint(closed,a+(b-a)*t);assert.ok(Math.hypot(q.x-expected[i].x,q.y-expected[i].y)<1e-8);}
});
