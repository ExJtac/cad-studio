import {test} from 'node:test';
import assert from 'node:assert/strict';
import {History,parseDocument,serializeDocument} from './cad.ts';
import {projectBreakPoint} from './break.ts';
import {ellipsePointAt} from './ellipse.ts';
const p=(x:number,y:number)=>({x,y});
const near=(a:{x:number;y:number},b:{x:number;y:number},tolerance=1e-8)=>assert.ok(Math.hypot(a.x-b.x,a.y-b.y)<tolerance,`${JSON.stringify(a)} != ${JSON.stringify(b)}`);
const full={kind:'ellipse' as const,center:p(0,0),majorAxis:p(4,0),ratio:.5,startParameter:0,sweepParameter:2*Math.PI};
const quarter={...full,sweepParameter:Math.PI/2};

test('global projection matches independent ellipse normal, rotation and endpoint controls',()=>{
 near(projectBreakPoint(full,p(2.7,2.4)),p(2.4,1.6));
 near(projectBreakPoint({...full,majorAxis:p(0,4)},p(-2.4,2.7)),p(-1.6,2.4));
 near(projectBreakPoint(quarter,p(5,-1)),p(4,0));
 assert.throws(()=>projectBreakPoint(full,p(0,0)),/ambiguous|multiple|unique|nearest/i);
 assert.throws(()=>projectBreakPoint(full,p(1,0)),/ambiguous|multiple|unique|nearest/i);
 near(projectBreakPoint(full,p(3.5,0)),p(4,0));
 near(projectBreakPoint(full,p(0,3)),p(0,2));
});

test('open ellipse Break retains prefix/suffix and one-step Undo',()=>{
 const history=new History();history.execute({type:'add',entity:{...quarter,id:'source',layerId:'0'}});const before=history.document;let count=0;
 const first=p(4*Math.cos(Math.PI/6),2*Math.sin(Math.PI/6)),second=p(4*Math.cos(Math.PI/3),2*Math.sin(Math.PI/3));
 const result=history.breakEntity('source',first,second,()=>`piece-${++count}`);assert.equal(result.changed,true);assert.deepEqual(result.pieceIds,['source','piece-1']);
 const [left,right]=history.document.entities;assert.ok(left.kind==='ellipse'&&right.kind==='ellipse');
 if(left.kind==='ellipse'&&right.kind==='ellipse'){
  near(ellipsePointAt(left,0),p(4,0));near(ellipsePointAt(left,1),first);near(ellipsePointAt(right,0),second);near(ellipsePointAt(right,1),p(0,2));
  for(const piece of [left,right]){assert.deepEqual(piece.majorAxis,full.majorAxis);assert.equal(piece.ratio,.5);}
 }
 assert.deepEqual(parseDocument(serializeDocument(history.document)),history.document);history.undo();assert.deepEqual(history.document,before);history.redo();assert.equal(history.document.entities.length,2);
});

test('full ellipse directed seam gap retains complement and rejects point split',()=>{
 const history=new History();history.execute({type:'add',entity:{...full,id:'source',layerId:'0'}});const before=history.document;
 assert.throws(()=>history.breakEntity('source',p(0,2),undefined,()=> 'unused'),/open|closed/i);assert.equal(history.document,before);
 const q=Math.SQRT1_2,first=p(4*q,-2*q),second=p(4*q,2*q);
 const result=history.breakEntity('source',first,second,()=> 'unused');assert.equal(result.changed,true);assert.deepEqual(result.pieceIds,['source']);
 const piece=history.document.entities[0];assert.equal(piece.kind,'ellipse');if(piece.kind!=='ellipse')throw Error('Expected ellipse');
 near(ellipsePointAt(piece,0),second);near(ellipsePointAt(piece,1),first);assert.ok(Math.abs(piece.sweepParameter-3*Math.PI/2)<1e-8);
 history.undo();assert.deepEqual(history.document,before);
});

test('endpoint no-op and locked or hidden source preserve redo and allocate no IDs',()=>{
 for(const blocked of ['none','locked','hidden'] as const){
  const history=new History();history.execute({type:'add',entity:{...quarter,id:'source',layerId:'0'}});
  if(blocked!=='none')history.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:blocked!=='hidden',locked:blocked==='locked'}});
  history.execute({type:'rename',name:'Changed'});history.undo();const before=history.document,revision=history.revision;let count=0;
  if(blocked==='none')assert.equal(history.breakEntity('source',p(4,0),undefined,()=>`piece-${++count}`).changed,false);
  else assert.throws(()=>history.breakEntity('source',p(2.4,1.6),undefined,()=>`piece-${++count}`));
  assert.equal(count,0);assert.equal(history.document,before);assert.equal(history.revision,revision);assert.equal(history.canRedo,true);
 }
});

test('ellipse projection remains usable under scale and translation with representable detail',()=>{
 for(const scale of [1e-100,1,1e100]){
  const ellipse={...full,majorAxis:p(4*scale,0)};
  near(projectBreakPoint(ellipse,p(2.7*scale,2.4*scale)),p(2.4*scale,1.6*scale),scale*1e-8);
 }
 const translated={...full,center:p(1e6,-2e6)};
 near(projectBreakPoint(translated,p(1e6+2.7,-2e6+2.4)),p(1e6+2.4,-2e6+1.6),1e-8);
});

test('reversed picks sort on an open arc; equal interior picks split without gap',()=>{
 const q=(angle:number)=>p(4*Math.cos(angle),2*Math.sin(angle));
 for(const equal of [false,true]){
  const history=new History();history.execute({type:'add',entity:{...quarter,id:'source',layerId:'0'}});const before=history.document;
  const first=q(equal?Math.PI/4:Math.PI/3),second=q(equal?Math.PI/4:Math.PI/6);
  const result=history.breakEntity('source',first,second,()=> 'second');assert.equal(result.changed,true);assert.deepEqual(result.pieceIds,['source','second']);
  const [left,right]=history.document.entities;assert.ok(left.kind==='ellipse'&&right.kind==='ellipse');
  if(left.kind==='ellipse'&&right.kind==='ellipse'){
   near(ellipsePointAt(left,1),equal?first:second);near(ellipsePointAt(right,0),equal?second:first);
  }
  history.undo();assert.deepEqual(history.document,before);
 }
});

test('extreme but representable aspect ratio retains the minor-axis projection',()=>{
 const ellipse={...full,ratio:1e-6};near(projectBreakPoint(ellipse,p(0,1e-5)),p(0,4e-6),1e-12);
});

test('distinct normal picks at one exact station intentionally split without gap',()=>{
 const ellipse={...quarter,majorAxis:p(5,0)};const history=new History();history.execute({type:'add',entity:{...ellipse,id:'source',layerId:'0'}});
 const result=history.breakEntity('source',p(6,4.5),p(8,7.5),()=> 'second');assert.equal(result.changed,true);assert.deepEqual(result.pieceIds,['source','second']);
 near(result.projectedPoints[0],p(4,1.5));near(result.projectedPoints[1],p(4,1.5));
 const [left,right]=history.document.entities;assert.ok(left.kind==='ellipse'&&right.kind==='ellipse');if(left.kind==='ellipse'&&right.kind==='ellipse'){near(ellipsePointAt(left,1),p(4,1.5));near(ellipsePointAt(right,0),p(4,1.5));}
});
