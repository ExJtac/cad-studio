import {test} from 'node:test';
import assert from 'node:assert/strict';
import {History,parseDocument,serializeDocument} from './cad.ts';
import {createControlSpline,splineDomain,splinePoint} from './spline.ts';
import {projectBreakPoint} from './break.ts';

const p=(x:number,y:number)=>({x,y});
const quarter=()=>createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});
const near=(actual:{x:number;y:number},expected:{x:number;y:number},tol=1e-9)=>assert.ok(Math.hypot(actual.x-expected.x,actual.y-expected.y)<tol,`${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);

test('global projection matches independent circle radial and parabola normal controls',()=>{
  near(projectBreakPoint(quarter(),p(Math.SQRT2,Math.SQRT2)),p(Math.SQRT1_2,Math.SQRT1_2));
  const parabola=createControlSpline([p(0,0),p(1,0),p(2,2)],2);
  near(projectBreakPoint(parabola,p(.9,.6)),p(1,.5));
});

test('open rational Break preserves retained geometry, source identity and one-step Undo',()=>{
  const shape=quarter(),history=new History();history.execute({type:'add',entity:{...shape,id:'source',layerId:'0'}});
  const before=history.document;let count=0;
  const result=history.breakEntity('source',p(Math.sqrt(3)/2,.5),p(.5,Math.sqrt(3)/2),()=>`piece-${++count}`);
  assert.equal(result.changed,true);assert.deepEqual(result.pieceIds,['source','piece-1']);assert.equal(history.document.entities.length,2);
  for(const entity of history.document.entities){
    assert.equal(entity.kind,'spline');assert.equal(entity.layerId,'0');if(entity.kind!=='spline')throw Error('Expected spline');
    const [a,b]=splineDomain(entity);
    for(let i=0;i<=20;i++){const q=splinePoint(entity,a+(b-a)*i/20);assert.ok(Math.abs(q.x*q.x+q.y*q.y-1)<1e-8);}
  }
  assert.deepEqual(parseDocument(serializeDocument(history.document)),history.document);
  history.undo();assert.deepEqual(history.document,before);history.redo();assert.equal(history.document.entities.length,2);
});

test('endpoint no-op and blocked layer preserve redo and do not allocate',()=>{
  const shape=quarter(),history=new History();history.execute({type:'add',entity:{...shape,id:'source',layerId:'0'}});
  history.execute({type:'rename',name:'Changed'});history.undo();const before=history.document,revision=history.revision;let count=0;
  const noOp=history.breakEntity('source',p(1,0),undefined,()=>`piece-${++count}`);assert.equal(noOp.changed,false);assert.equal(count,0);assert.equal(history.document,before);assert.equal(history.revision,revision);assert.equal(history.canRedo,true);
  history.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:true}});const locked=history.document;
  assert.throws(()=>history.breakEntity('source',p(Math.SQRT1_2,Math.SQRT1_2),undefined,()=>`piece-${++count}`));assert.equal(count,0);assert.equal(history.document,locked);
});

test('closed rational spline removes directed seam-crossing interval and rejects point split',()=>{
  const w=Math.SQRT1_2;
  const circle=createControlSpline([p(1,0),p(1,1),p(0,1),p(-1,1),p(-1,0),p(-1,-1),p(0,-1),p(1,-1),p(1,0)],2,
    {form:'closed',weights:[1,w,1,w,1,w,1,w,1],knots:[0,0,0,.25,.25,.5,.5,.75,.75,1,1,1]});
  const history=new History();history.execute({type:'add',entity:{...circle,id:'source',layerId:'0'}});const before=history.document;
  assert.throws(()=>history.breakEntity('source',p(Math.SQRT1_2,Math.SQRT1_2),undefined,()=> 'unused'),/open|closed/i);assert.equal(history.document,before);
  const result=history.breakEntity('source',p(Math.SQRT1_2,-Math.SQRT1_2),p(Math.SQRT1_2,Math.SQRT1_2),()=> 'unused');
  assert.equal(result.changed,true);assert.deepEqual(result.pieceIds,['source']);const survivor=history.document.entities[0];assert.equal(survivor.kind,'spline');if(survivor.kind!=='spline')throw Error('Expected spline');
  assert.equal(survivor.form,'open');const [a,b]=splineDomain(survivor);near(splinePoint(survivor,a),p(Math.SQRT1_2,Math.SQRT1_2));near(splinePoint(survivor,b),p(Math.SQRT1_2,-Math.SQRT1_2));
  const middle=splinePoint(survivor,(a+b)/2);assert.ok(middle.x<-.9);history.undo();assert.deepEqual(history.document,before);
});

test('equal nearest points at distinct path stations refuse instead of guessing',()=>{
  const loop=createControlSpline([p(0,0),p(3,4),p(-3,4),p(0,0)],3);
  assert.throws(()=>projectBreakPoint(loop,p(0,0)),/ambiguous|multiple|unique|distinct/i);
  near(projectBreakPoint(loop,p(0,5)),p(0,3),1e-8);
});

test('shape-changing Break clears stale fit facts but preserves independent normal and Undo',async()=>{
  const {createFitSpline}=await import('./spline-fit.ts');
  const shape=createFitSpline({points:[p(0,0),p(10,0)],parameterization:'uniform',tolerance:0});
  const history=new History();history.execute({type:'add',entity:{...shape,id:'source',layerId:'0',exchange:{fitPoints:[p(0,0),p(10,0)],normalZ:-1,fitTolerance:.1,knotTolerance:.001,controlTolerance:.002,startTangent:p(1,0),endTangent:p(1,0)}}});
  const before=history.document;const noOp=history.breakEntity('source',p(0,0),undefined,()=> 'unused');assert.equal(noOp.changed,false);assert.equal(history.document,before);
  const result=history.breakEntity('source',p(3,0),p(7,0),()=> 'second');assert.equal(result.removedFitData,true);assert.equal(result.removedExchangeTolerances,true);
  for(const piece of history.document.entities){assert.equal(piece.kind,'spline');if(piece.kind!=='spline')throw Error('Expected spline');assert.equal(piece.fit,undefined);assert.equal(piece.exchange?.normalZ,-1);assert.equal(piece.exchange?.fitPoints.length,0);assert.equal(piece.exchange?.fitTolerance,undefined);assert.equal(piece.exchange?.startTangent,undefined);}
  history.undo();assert.deepEqual(history.document,before);
});

test('projection examines all spans and supports unclamped and degree-25 controls',()=>{
  const path=createControlSpline([p(0,0),p(100,0),p(100,1),p(0,1)],1,{knots:[0,0,1,2,3,3]});
  near(projectBreakPoint(path,p(10,.9)),p(10,1));
  const unclamped=createControlSpline([p(0,0),p(2,0),p(4,0)],2,{knots:[-2,-1,0,1,2,3]});
  near(projectBreakPoint(unclamped,p(2,1)),p(2,0));
  const high=createControlSpline(Array.from({length:26},(_,i)=>p(i,0)),25);
  near(projectBreakPoint(high,p(12.5,2)),p(12.5,0));
});

test('periodic weighted Break across seam retains the forward complement',()=>{
  const shape=createControlSpline([p(0,0),p(4,0),p(4,3),p(0,3)],3,
    {form:'periodic',knots:[0,1,2,3,4],weights:[1,2,1,.5]});
  const history=new History();history.execute({type:'add',entity:{...shape,id:'source',layerId:'0'}});const before=history.document;
  const first=splinePoint(shape,3.2),second=splinePoint(shape,.8);
  const result=history.breakEntity('source',first,second,()=> 'unused');assert.equal(result.changed,true);assert.deepEqual(result.pieceIds,['source']);
  const survivor=history.document.entities[0];assert.equal(survivor.kind,'spline');if(survivor.kind!=='spline')throw Error('Expected spline');assert.equal(survivor.form,'open');
  const [a,b]=splineDomain(survivor);near(splinePoint(survivor,a),second,1e-8);near(splinePoint(survivor,b),first,1e-8);
  for(const t of [.2,.4,.6,.8])near(splinePoint(survivor,a+(b-a)*t),splinePoint(shape,.8+2.4*t),1e-8);
  history.undo();assert.deepEqual(history.document,before);
});

test('distinct cuts that alias one parameter refuse without mutation; wider gap works',()=>{
  const shape=createControlSpline([p(0,0),p(1e16,0)],1);
  const history=new History();history.execute({type:'add',entity:{...shape,id:'source',layerId:'0'}});
  history.execute({type:'rename',name:'Changed'});history.undo();const before=history.document,revision=history.revision;let count=0;
  assert.throws(()=>history.breakEntity('source',p(7000000000000009,0),p(7000000000000010,0),()=>`piece-${++count}`),/precision|distinct|represent/i);
  assert.equal(count,0);assert.equal(history.document,before);assert.equal(history.revision,revision);assert.equal(history.canRedo,true);
  const result=history.breakEntity('source',p(7000000000000000,0),p(7000000000000020,0),()=>`piece-${++count}`);
  assert.equal(result.changed,true);assert.deepEqual(result.pieceIds,['source','piece-1']);history.undo();assert.deepEqual(history.document,before);
});

test('same interior pick intentionally splits without a gap',()=>{
  const history=new History();history.execute({type:'add',entity:{...quarter(),id:'source',layerId:'0'}});
  const q=p(Math.SQRT1_2,Math.SQRT1_2);const result=history.breakEntity('source',q,q,()=> 'second');
  assert.equal(result.changed,true);assert.deepEqual(result.pieceIds,['source','second']);
  const pieces=history.document.entities;assert.ok(pieces[0].kind==='spline'&&pieces[1].kind==='spline');
  if(pieces[0].kind==='spline'&&pieces[1].kind==='spline'){
    near(splinePoint(pieces[0],splineDomain(pieces[0])[1]),q);near(splinePoint(pieces[1],splineDomain(pieces[1])[0]),q);
  }
});

test('translated projection alias refuses wrong cut coordinates with a representable control',()=>{
  const shape=createControlSpline([p(-7e15,0),p(3e15,0)],1);
  const history=new History();history.execute({type:'add',entity:{...shape,id:'source',layerId:'0'}});
  history.execute({type:'rename',name:'Changed'});history.undo();const before=history.document,revision=history.revision;let count=0;
  assert.throws(()=>history.breakEntity('source',p(0,1),p(.001,1),()=>`piece-${++count}`),/precision|represent|distinct|resolution/i);
  assert.equal(history.document,before);assert.equal(history.revision,revision);assert.equal(history.canRedo,true);assert.equal(count,0);
  const result=history.breakEntity('source',p(-2e15,1),undefined,()=>`piece-${++count}`);
  assert.equal(result.changed,true);near(result.projectedPoints[0],p(-2e15,0));history.undo();assert.deepEqual(history.document,before);
});

test('degree-25 and unclamped spline Break preserve source locus at retained stations',()=>{
  const cases=[createControlSpline(Array.from({length:26},(_,i)=>p(i,0)),25),
    createControlSpline([p(0,0),p(2,0),p(4,0)],2,{knots:[-2,-1,0,1,2,3]})];
  for(const shape of cases){
    const history=new History();history.execute({type:'add',entity:{...shape,id:'source',layerId:'0'}});const before=history.document;
    const [a,b]=splineDomain(shape),first=splinePoint(shape,a+(b-a)*.25),second=splinePoint(shape,a+(b-a)*.75);
    const result=history.breakEntity('source',first,second,()=> 'second');assert.equal(result.changed,true);assert.equal(result.pieceIds.length,2);
    for(const piece of history.document.entities){assert.equal(piece.kind,'spline');if(piece.kind!=='spline')throw Error('Expected spline');assert.equal(piece.degree,shape.degree);
      const [start,end]=splineDomain(piece);for(const t of [0,.5,1]){const u=start+(end-start)*t;near(splinePoint(piece,u),splinePoint(shape,u),1e-8);}}
    history.undo();assert.deepEqual(history.document,before);
  }
});
