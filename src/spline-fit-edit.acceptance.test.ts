import {test} from 'node:test';
import assert from 'node:assert/strict';
import {History, parseDocument, serializeDocument} from './cad.ts';
import {createFitSpline} from './spline-fit.ts';
import {createControlSpline, splineDomain, splinePoint} from './spline.ts';

const p = (x:number,y:number) => ({x,y});
const fit = () => createFitSpline({
  points:[p(0,0),p(2,1),p(4,-1),p(6,0)],
  parameterization:'uniform', tolerance:0,
});

test('fit point edits retain authored data and failed edits preserve redo',()=>{
  const history = new History();
  history.execute({type:'add', entity:{...fit(),id:'s',layerId:'0'}});
  history.execute({type:'rename',name:'changed'});
  history.undo();
  const before=history.document,revision=history.revision;
  assert.throws(()=>history.editSpline('s',{kind:'delete-fit',index:99}));
  assert.equal(history.document,before);assert.equal(history.revision,revision);assert.equal(history.canRedo,true);
  history.editSpline('s',{kind:'add-fit',index:3,point:p(3,.5)});
  history.editSpline('s',{kind:'move-fit',index:3,point:p(3,.75)});
  let shape=history.document.entities[0];assert.equal(shape.kind,'spline');
  if(shape.kind!=='spline')throw Error('Expected spline');
  assert.deepEqual(shape.fit?.points[2],p(3,.75));
  history.editSpline('s',{kind:'delete-fit',index:3});
  shape=history.document.entities[0];assert.equal(shape.kind,'spline');
  if(shape.kind==='spline')assert.deepEqual(shape.fit?.points,fit().fit?.points);
  assert.deepEqual(parseDocument(serializeDocument(history.document)),history.document);
  history.undo();history.undo();history.undo();assert.deepEqual(history.document,before);
});

test('smooth fit data allows a kink marker without forcing a corner',()=>{
  const smooth=createFitSpline({points:[p(0,0),p(1,0),p(2,0),p(3,0)],parameterization:'uniform',tolerance:0});
  const history=new History();history.execute({type:'add',entity:{...smooth,id:'s',layerId:'0'}});
  const before=history.document;history.editSpline('s',{kind:'kink-fit',index:2});
  const shape=history.document.entities[0];assert.equal(shape.kind,'spline');
  if(shape.kind!=='spline')throw Error('Expected spline');
  const [a,b]=splineDomain(shape);const site=splinePoint(shape,a+(b-a)/3);
  assert.ok(Math.abs(site.x-1)<1e-10&&Math.abs(site.y)<1e-10);
  history.undo();assert.deepEqual(history.document,before);
});

test('fit options and tangent changes are one undoable authored-data edit',()=>{
  const history=new History();history.execute({type:'add',entity:{...fit(),id:'s',layerId:'0'}});
  const before=history.document;
  history.editSpline('s',{kind:'fit-options',parameterization:'chord',tolerance:.2,startTangent:p(1,0),endTangent:p(1,0)});
  const shape=history.document.entities[0];assert.equal(shape.kind,'spline');
  if(shape.kind!=='spline')throw Error('Expected spline');
  assert.equal(shape.fit?.parameterization,'chord');assert.equal(shape.fit?.tolerance,.2);
  assert.deepEqual(shape.fit?.startTangent,p(1,0));assert.deepEqual(shape.fit?.endTangent,p(1,0));
  const [a,b]=splineDomain(shape);const first=splinePoint(shape,a),last=splinePoint(shape,b);
  assert.ok(Math.hypot(first.x,first.y)<1e-10);assert.ok(Math.hypot(last.x-6,last.y)<1e-10);
  history.undo();assert.deepEqual(history.document,before);
});

test('opening elevated periodic fit retains the original prefix rather than refitting',()=>{
  const original=createFitSpline({points:[p(0,0),p(4,0),p(4,3),p(0,3)],parameterization:'uniform',tolerance:0},'periodic');
  const history=new History();history.execute({type:'add',entity:{...original,id:'s',layerId:'0'}});
  history.editSpline('s',{kind:'elevate',degree:5});
  const elevated=history.document.entities[0];assert.equal(elevated.kind,'spline');if(elevated.kind!=='spline')throw Error('Expected spline');
  const before=history.document;const [a,b]=splineDomain(elevated);const last=a+(b-a)*.75;
  const expected=[0,.1,.25,.5,.75,1].map(t=>splinePoint(elevated,a+(last-a)*t));
  history.editSpline('s',{kind:'open-fit'});const opened=history.document.entities[0];assert.equal(opened.kind,'spline');if(opened.kind!=='spline')throw Error('Expected spline');
  assert.equal(opened.form,'open');assert.equal(opened.degree,5);const [start,end]=splineDomain(opened);
  for(const [i,t] of [0,.1,.25,.5,.75,1].entries()){const actual=splinePoint(opened,start+(end-start)*t);assert.ok(Math.hypot(actual.x-expected[i].x,actual.y-expected[i].y)<1e-9);}
  history.undo();assert.deepEqual(history.document,before);
});

test('moving a kinked asymmetric fit site retains C0 and permits distinct one-sided tangents',()=>{
  const history=new History();history.execute({type:'add',entity:{...fit(),id:'s',layerId:'0'}});
  history.editSpline('s',{kind:'kink-fit',index:2});history.editSpline('s',{kind:'move-fit',index:2,point:p(2,3)});
  const shape=history.document.entities[0];assert.equal(shape.kind,'spline');if(shape.kind!=='spline')throw Error('Expected spline');
  const [a,b]=splineDomain(shape),site=a+(b-a)/3,delta=(b-a)*1e-6;
  const center=splinePoint(shape,site),left=splinePoint(shape,site-delta),right=splinePoint(shape,site+delta);
  assert.ok(Math.hypot(center.x-2,center.y-3)<1e-9);
  const lx=(center.x-left.x)/delta,ly=(center.y-left.y)/delta,rx=(right.x-center.x)/delta,ry=(right.y-center.y)/delta;
  assert.ok(Math.abs(lx*ry-ly*rx)>1e-2,`Expected distinct one-sided tangents: ${lx},${ly}; ${rx},${ry}`);
});

test('control-to-fit conversion records authored fit and is undoable when geometry changes',()=>{
  const control=createControlSpline([p(0,0),p(1,4),p(2,-3),p(3,4),p(4,0)],4,{weights:[1,2,.5,2,1]});
  const history=new History();history.execute({type:'add',entity:{...control,id:'s',layerId:'0'}});const before=history.document;
  history.editSpline('s',{kind:'convert-fit',parameterization:'uniform'});const converted=history.document.entities[0];assert.equal(converted.kind,'spline');
  if(converted.kind!=='spline')throw Error('Expected spline');assert.equal(converted.degree,3);assert.equal(converted.fit?.parameterization,'uniform');
  const [a,b]=splineDomain(control),[c,d]=splineDomain(converted);const x=splinePoint(control,a+(b-a)*.3),y=splinePoint(converted,c+(d-c)*.3);
  assert.ok(Math.hypot(x.x-y.x,x.y-y.y)>1e-4);history.undo();assert.deepEqual(history.document,before);
});

test('DXF reports nonstandard kink facts omitted while native keeps them',async()=>{
  const {writeDxf,readDxf}=await import('./dxf.ts');const history=new History();
  history.execute({type:'add',entity:{...fit(),id:'s',layerId:'0'}});history.editSpline('s',{kind:'kink-fit',index:2});
  const native=history.document;const output=writeDxf(native);
  assert.ok(output.warnings.some(w=>/omits native fit kink, closure tangent or parameter-site editing facts/i.test(w)),JSON.stringify(output.warnings));
  assert.equal(readDxf(output.source).document.entities[0].kind,'spline');
  assert.deepEqual(parseDocument(serializeDocument(native)),native);
});


test('periodic seam tangent follows declared secant magnitude and keeps common C1',async()=>{
  const {splineJet}=await import('./spline.ts');
  const points=[p(0,0),p(4,0),p(4,3),p(0,3)];
  const history=new History();history.execute({type:'add',entity:{...createFitSpline({points,parameterization:'uniform',tolerance:0},'periodic'),id:'s',layerId:'0'}});
  const before=history.document;history.editSpline('s',{kind:'fit-options',seamTangent:p(1,0)});
  const shape=history.document.entities[0];assert.equal(shape.kind,'spline');if(shape.kind!=='spline')throw Error('Expected spline');
  const [a,b]=splineDomain(shape),left=splineJet(shape,b,'left'),right=splineJet(shape,a,'right');
  assert.ok(Math.hypot(left.point.x-right.point.x,left.point.y-right.point.y)<1e-10);
  assert.ok(Math.hypot(left.first.x-12,left.first.y)<1e-9);assert.ok(Math.hypot(right.first.x-12,right.first.y)<1e-9);
  history.undo();assert.deepEqual(history.document,before);
});

test('native v18 rejects v19 kink facts and malformed v19 sites atomically',()=>{
  const history=new History();history.execute({type:'add',entity:{...fit(),id:'s',layerId:'0'}});
  history.editSpline('s',{kind:'kink-fit',index:2});const source=JSON.parse(serializeDocument(history.document));
  assert.equal(source.version,20);assert.throws(()=>parseDocument(JSON.stringify({...source,version:18})));
  const invalid=structuredClone(source);invalid.entities[0].fit.sites=[0,.9,.4,1];assert.throws(()=>parseDocument(JSON.stringify(invalid)));
  const {id:_id,layerId:_layerId,...geometry}=invalid.entities[0];
  const before=history.document,revision=history.revision;assert.throws(()=>history.execute({type:'edit-geometry',id:'s',geometry}));
  assert.equal(history.document,before);assert.equal(history.revision,revision);
});
