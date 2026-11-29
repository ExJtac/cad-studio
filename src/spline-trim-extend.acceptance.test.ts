import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, parseDocument, serializeDocument } from './cad.ts';
import { createControlSpline, splineDomain, splinePoint } from './spline.ts';
import { trimGeometry, extendGeometry } from './edge-edits.ts';
import { extendSplineGeometry } from './spline-edge-edits.ts';

const p = (x:number,y:number) => ({x,y});
const line = (x1:number,y1:number,x2:number,y2:number) => ({kind:'line' as const,start:p(x1,y1),end:p(x2,y2)});
const quarter = () => createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});
const near = (a:number,b:number,tol=1e-8) => assert.ok(Math.abs(a-b)<tol,`${a} != ${b}`);

test('rational spline Trim retains two original quarter-circle intervals and History', () => {
  const history=new History();
  history.execute([{type:'add',entity:{...quarter(),id:'target',layerId:'0'}},
    {type:'add',entity:{...line(.5,0,.5,2),id:'a',layerId:'0'}},
    {type:'add',entity:{...line(Math.sqrt(3)/2,0,Math.sqrt(3)/2,2),id:'b',layerId:'0'}}]);
  const before=history.document;
  history.execute({type:'trim',targetId:'target',boundaryIds:['a','b'],pick:p(Math.SQRT1_2,Math.SQRT1_2),splitId:'second'});
  const pieces=history.document.entities.filter(entity=>entity.kind==='spline');assert.equal(pieces.length,2);assert.equal(pieces[0].id,'target');assert.equal(pieces[1].id,'second');
  for(const piece of pieces){if(piece.kind!=='spline')throw Error('Expected spline');const [a,b]=splineDomain(piece);for(let i=0;i<=8;i++){const q=splinePoint(piece,a+(b-a)*i/8);near(q.x*q.x+q.y*q.y,1);}}
  const edited=history.document;assert.deepEqual(parseDocument(serializeDocument(edited)),edited);history.undo();assert.deepEqual(history.document,before);history.redo();assert.deepEqual(history.document,edited);
});

test('spline boundary trims a line at the rational quarter-circle intersection', () => {
  const pieces=trimGeometry(line(-1,.5,2,.5),[quarter()],p(0,.5));
  assert.equal(pieces.length,1);assert.equal(pieces[0].kind,'line');
  if(pieces[0].kind!=='line')throw Error('Expected line');near(pieces[0].start.x,Math.sqrt(3)/2);near(pieces[0].end.x,2);
});

test('locked spline target refuses atomically and retains redo', () => {
  const history=new History();history.execute([{type:'add',entity:{...quarter(),id:'target',layerId:'0'}},{type:'add',entity:{...line(.5,0,.5,2),id:'cut',layerId:'0'}}]);
  history.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:true}});history.execute({type:'rename',name:'temporary'});history.undo();
  const before=history.document,revision=history.revision;
  assert.throws(()=>history.execute({type:'trim',targetId:'target',boundaryIds:['cut'],pick:p(.9,.4),splitId:'unused'}),/lock/i);
  assert.equal(history.document,before);assert.equal(history.revision,revision);assert.equal(history.canRedo,true);
});


test('spline Extend adds straight tangent while preserving the original quarter-circle', () => {
  const shape=quarter();
  const result=extendGeometry(shape,[line(-1,-1,-1,2)],'end');
  assert.equal(result.kind,'spline');if(result.kind!=='spline')throw Error('Expected spline');
  const [a,b]=splineDomain(result);const start=splinePoint(result,a),end=splinePoint(result,b);
  near(start.x,1);near(start.y,0);near(end.x,-1);near(end.y,1);
  const mapped=extendSplineGeometry(shape,[line(-1,-1,-1,2)],'end');
  const map=mapped.intervals[0];
  for(const t of [0,.2,.5,.8,1]) {
    const source=splinePoint(shape,map.source[0]+t*(map.source[1]-map.source[0]));
    const output=splinePoint(mapped.spline,map.output[0]+t*(map.output[1]-map.output[0]));
    near(source.x,output.x);near(source.y,output.y);
    const extra=splinePoint(mapped.spline,mapped.extension[0]+t*(mapped.extension[1]-mapped.extension[0]));
    near(extra.y,1);
  }
});

test('shape-changing spline Trim clears fit facts and Undo restores them', async () => {
  const { createFitSpline } = await import('./spline-fit.ts');
  const shape=createFitSpline({points:[p(0,0),p(10,0)],parameterization:'uniform',tolerance:0});
  const history=new History();history.execute([{type:'add',entity:{...shape,id:'target',layerId:'0',exchange:{fitPoints:[p(0,0),p(10,0)],normalZ:-1,fitTolerance:.1,knotTolerance:.001,controlTolerance:.002,startTangent:p(1,0),endTangent:p(1,0)}}},{type:'add',entity:{...line(3,-1,3,1),id:'a',layerId:'0'}},{type:'add',entity:{...line(7,-1,7,1),id:'b',layerId:'0'}}]);
  const before=history.document;history.execute({type:'trim',targetId:'target',boundaryIds:['a','b'],pick:p(5,0),splitId:'second'});
  for(const entity of history.document.entities.filter(e=>e.kind==='spline')){if(entity.kind!=='spline')throw Error('Expected spline');assert.equal(entity.fit,undefined);assert.equal(entity.exchange?.normalZ,-1);assert.equal(entity.exchange?.fitPoints.length,0);assert.equal(entity.exchange?.fitTolerance,undefined);}
  history.undo();assert.deepEqual(history.document,before);
});

test('spline boundary trims tapered polyline using the original width stations', () => {
  const history=new History();
  history.execute([{type:'add',entity:{kind:'polyline',id:'wide',layerId:'0',closed:false,vertices:[{point:p(-1,.5),bulge:0,width:{start:2,end:8}},{point:p(2,.5),bulge:0}]}},{type:'add',entity:{...quarter(),id:'cut',layerId:'0'}}]);
  history.execute({type:'trim',targetId:'wide',boundaryIds:['cut'],pick:p(0,.5)});
  const result=history.document.entities.find(e=>e.id==='wide');assert.equal(result?.kind,'polyline');if(result?.kind!=='polyline')throw Error('Expected polyline');
  near(result.vertices[0].point.x,Math.sqrt(3)/2);near(result.vertices[0].width!.start,2+2*(1+Math.sqrt(3)/2));near(result.vertices[0].width!.end,8);
});

test('closed rational spline Trim retains the complement across its seam', () => {
  const w=Math.SQRT1_2;
  const circle=createControlSpline([p(1,0),p(1,1),p(0,1),p(-1,1),p(-1,0),p(-1,-1),p(0,-1),p(1,-1),p(1,0)],2,{form:'closed',weights:[1,w,1,w,1,w,1,w,1],knots:[0,0,0,.25,.25,.5,.5,.75,.75,1,1,1]});
  const result=trimGeometry(circle,[line(.5,-2,.5,2)],p(1,0));assert.equal(result.length,1);assert.equal(result[0].kind,'spline');
  if(result[0].kind!=='spline')throw Error('Expected spline');assert.equal(result[0].form,'open');
  const [a,b]=splineDomain(result[0]),start=splinePoint(result[0],a),end=splinePoint(result[0],b);
  near(start.x,.5);near(end.x,.5);near(Math.abs(start.y),Math.sqrt(3)/2);near(Math.abs(end.y),Math.sqrt(3)/2);
  assert.ok(splinePoint(result[0],(a+b)/2).x<-.9);
});
