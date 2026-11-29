import {test} from 'node:test';
import assert from 'node:assert/strict';
import {History,parseDocument,serializeDocument} from './cad.ts';
import {createControlSpline,splineDomain,splinePoint} from './spline.ts';
const p=(x:number,y:number)=>({x,y});
const quarter=()=>createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});
const near=(a:{x:number;y:number},b:{x:number;y:number},tolerance=1e-9)=>assert.ok(Math.hypot(a.x-b.x,a.y-b.y)<tolerance,`${JSON.stringify(a)} != ${JSON.stringify(b)}`);

test('rational spline plus reversed line retains exact mixed locus and one-step Undo',()=>{
  const history=new History();history.execute({type:'add-many',entities:[
    {...quarter(),id:'source',layerId:'0'},
    {kind:'line',id:'line',layerId:'0',start:p(-1,1),end:p(0,1)},
  ]});
  const before=history.document;const result=history.joinEntities('source',['line']);
  assert.deepEqual(result.consumedIds,['line']);assert.equal(history.document.entities.length,1);
  assert.deepEqual(result.intervals,[{sourceId:'source',source:[0,1],output:[0,1],parameterization:'affine'},{sourceId:'line',source:[1,0],output:[1,2],parameterization:'affine'}]);
  const joined=history.document.entities[0];assert.equal(joined.kind,'spline');if(joined.kind!=='spline')throw Error('Expected spline');
  assert.equal(joined.id,'source');assert.equal(joined.layerId,'0');const [a,b]=splineDomain(joined);
  near(splinePoint(joined,a),p(1,0));near(splinePoint(joined,b),p(-1,1));
  let sawCircle=false,sawLine=false;
  for(let i=0;i<=200;i++){
    const q=splinePoint(joined,a+(b-a)*i/200);
    const circle=Math.abs(Math.hypot(q.x,q.y)-1),line=Math.abs(q.y-1);
    assert.ok((q.x>=-1e-9&&q.y>=-1e-9&&circle<1e-8)||(q.x<=1e-9&&q.x>=-1-1e-9&&line<1e-8),JSON.stringify(q));
    if(q.x>.1&&q.y<.99)sawCircle=true;if(q.x<-.1)sawLine=true;
  }
  assert.ok(sawCircle&&sawLine);assert.deepEqual(parseDocument(serializeDocument(history.document)),history.document);
  history.undo();assert.deepEqual(history.document,before);history.redo();assert.equal(history.document.entities.length,1);
});

test('explicit ellipse source extends same support through gaps and Close becomes full ellipse',()=>{
  const history=new History();history.execute({type:'add-many',entities:[
    {kind:'ellipse',id:'source',layerId:'0',center:p(0,0),majorAxis:p(4,0),ratio:.5,startParameter:0,sweepParameter:Math.PI/2},
    {kind:'ellipse',id:'other',layerId:'0',center:p(0,0),majorAxis:p(-4,0),ratio:.5,startParameter:0,sweepParameter:Math.PI/2},
  ]});
  const before=history.document;const result=history.joinEntities('source',['other']);assert.deepEqual(result.consumedIds,['other']);
  const joined=history.document.entities[0];assert.equal(joined.kind,'ellipse');if(joined.kind!=='ellipse')throw Error('Expected ellipse');
  assert.ok(Math.abs(joined.sweepParameter-3*Math.PI/2)<1e-12);assert.equal(joined.id,'source');
  history.joinEntities('source',[],true);const full=history.document.entities[0];assert.equal(full.kind,'ellipse');if(full.kind==='ellipse'){assert.equal(full.startParameter,0);assert.ok(Math.abs(full.sweepParameter-2*Math.PI)<1e-12);}
  history.undo();history.undo();assert.deepEqual(history.document,before);
});

test('source-less mixed ellipse and line join only at actual endpoint',()=>{
  const history=new History();history.execute({type:'add-many',entities:[
    {kind:'line',id:'first',layerId:'0',start:p(-2,2),end:p(0,2)},
    {kind:'ellipse',id:'ellipse',layerId:'0',center:p(0,0),majorAxis:p(4,0),ratio:.5,startParameter:0,sweepParameter:Math.PI/2},
    {kind:'line',id:'isolated',layerId:'0',start:p(20,0),end:p(21,0)},
  ]});const before=history.document;
  const result=history.joinMultiple(['first','ellipse','isolated']);assert.equal(result.changed,true);
  assert.ok(result.groups.some(group=>group.outputId==='first'&&group.kind==='spline'));
  const group=result.groups.find(group=>group.outputId==='first')!;assert.deepEqual(group.intervals,[{sourceId:'first',source:[0,1],output:[0,1],parameterization:'affine'},{sourceId:'ellipse',source:[1,0],output:[1,2],parameterization:'rational-angle',conicWeight:Math.SQRT1_2}]);
  assert.ok(result.skipped.some(skip=>skip.id==='isolated'));const joined=history.document.entities.find(e=>e.id==='first');
  assert.equal(joined?.kind,'spline');if(joined?.kind!=='spline')throw Error('Expected spline');
  const [a,b]=splineDomain(joined);near(splinePoint(joined,a),p(-2,2));near(splinePoint(joined,b),p(4,0));
  for(const t of [.1,.25,.5,.75,.9]){const theta=Math.PI/2-2*Math.atan2(Math.SQRT1_2*t,1-t+Math.SQRT1_2*t);near(splinePoint(joined,1+t),p(4*Math.cos(theta),2*Math.sin(theta)));}
  for(let i=0;i<=200;i++){
    const q=splinePoint(joined,a+(b-a)*i/200);
    assert.ok((q.x<=1e-9&&q.x>=-2-1e-9&&Math.abs(q.y-2)<1e-8)||
      (q.x>=-1e-9&&q.y>=-1e-9&&Math.abs(q.x*q.x/16+q.y*q.y/4-1)<1e-8),JSON.stringify(q));
  }
  history.undo();assert.deepEqual(history.document,before);
});

test('fit and active polyline width losses are separately reported and Undo restores facts',async()=>{
  const {createFitSpline}=await import('./spline-fit.ts');
  const shape=createFitSpline({points:[p(0,0),p(1,0)],parameterization:'uniform',tolerance:0});
  const history=new History();history.execute({type:'add-many',entities:[
    {...shape,id:'source',layerId:'0',exchange:{fitPoints:[p(0,0),p(1,0)],normalZ:-1,knotTolerance:.001,controlTolerance:.002}},
    {kind:'polyline',id:'wide',layerId:'0',closed:false,vertices:[{point:p(1,0),bulge:0,width:{start:2,end:4}},{point:p(3,0),bulge:0,width:{start:5,end:7}}]},
  ]});
  const before=history.document;const result=history.joinEntities('source',['wide']);assert.deepEqual(result.consumedIds,['wide']);
  assert.ok(result.lostSplineData.some(loss=>loss.id==='source'&&loss.authoredFit&&loss.importedFit&&loss.knotTolerance&&loss.controlTolerance));
  const width=result.lostActiveWidths.find(loss=>loss.id==='wide');assert.ok(width);assert.deepEqual(width.widths,[{segment:0,width:{start:2,end:4}}]);
  assert.ok(result.lostDormantWidths.some(loss=>loss.id==='wide'));const joined=history.document.entities[0];assert.equal(joined.kind,'spline');
  if(joined.kind==='spline'){assert.equal(joined.fit,undefined);const [a,b]=splineDomain(joined);for(let i=0;i<=20;i++){const q=splinePoint(joined,a+(b-a)*i/20);assert.ok(Math.abs(q.y)<1e-10&&q.x>=-1e-9&&q.x<=3+1e-9);}}
  history.undo();assert.deepEqual(history.document,before);
});

test('locked member of one mixed group refuses all source-less groups atomically',()=>{
  const history=new History();history.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:false}});
  const second=createControlSpline([p(11,0),p(11,1),p(10,1)],2,{weights:[1,Math.SQRT1_2,1]});
  history.execute({type:'add-many',entities:[{...quarter(),id:'a',layerId:'0'},
    {kind:'line',id:'b',layerId:'0',start:p(0,1),end:p(-1,1)},
    {...second,id:'c',layerId:'0'},{kind:'line',id:'d',layerId:'locked',start:p(10,1),end:p(9,1)}]});
  history.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:true}});
  history.execute({type:'rename',name:'Changed'});history.undo();const before=history.document,revision=history.revision;
  assert.throws(()=>history.joinMultiple(['a','b','c','d']),/lock|layer/i);assert.equal(history.document,before);assert.equal(history.revision,revision);assert.equal(history.canRedo,true);
});

test('degree-25 spline joins a line without reducing degree or creating off-line geometry',()=>{
  const source=createControlSpline(Array.from({length:26},(_,i)=>p(i/25,0)),25);
  const history=new History();history.execute({type:'add-many',entities:[{...source,id:'source',layerId:'0'},
    {kind:'line',id:'line',layerId:'0',start:p(1,0),end:p(2,0)}]});
  const before=history.document;const result=history.joinEntities('source',['line']);assert.deepEqual(result.consumedIds,['line']);
  const joined=history.document.entities[0];assert.equal(joined.kind,'spline');if(joined.kind!=='spline')throw Error('Expected spline');assert.equal(joined.degree,25);
  const [a,b]=splineDomain(joined);near(splinePoint(joined,a),p(0,0));near(splinePoint(joined,b),p(2,0));
  for(let i=0;i<=20;i++){const q=splinePoint(joined,a+(b-a)*i/20);assert.ok(Math.abs(q.y)<1e-10&&q.x>=-1e-10&&q.x<=2+1e-10);}
  history.undo();assert.deepEqual(history.document,before);
});

test('mixed cycle becomes closed nonperiodic spline without inventing a smooth seam',()=>{
  const history=new History();history.execute({type:'add-many',entities:[{...quarter(),id:'source',layerId:'0'},
    {kind:'line',id:'left',layerId:'0',start:p(0,1),end:p(0,0)},
    {kind:'line',id:'bottom',layerId:'0',start:p(0,0),end:p(1,0)}]});const before=history.document;
  const result=history.joinMultiple(['source','left','bottom']);assert.equal(result.changed,true);const joined=history.document.entities[0];
  assert.equal(joined.kind,'spline');if(joined.kind!=='spline')throw Error('Expected spline');assert.equal(joined.form,'closed');assert.equal(joined.id,'source');
  const [a,b]=splineDomain(joined);near(splinePoint(joined,a),p(1,0));near(splinePoint(joined,b),p(1,0));
  history.undo();assert.deepEqual(history.document,before);
});

test('ambiguous spline branch is skipped while an independent mixed group commits',()=>{
  const far=createControlSpline([p(11,0),p(11,1),p(10,1)],2,{weights:[1,Math.SQRT1_2,1]});
  const history=new History();history.execute({type:'add-many',entities:[{...quarter(),id:'source',layerId:'0'},
    {kind:'line',id:'branch-a',layerId:'0',start:p(0,1),end:p(-1,1)},
    {kind:'line',id:'branch-b',layerId:'0',start:p(0,1),end:p(0,2)},
    {...far,id:'other',layerId:'0'},{kind:'line',id:'other-line',layerId:'0',start:p(10,1),end:p(9,1)}]});
  const before=history.document;const result=history.joinMultiple(['source','branch-a','branch-b','other','other-line']);
  assert.equal(result.changed,true);assert.ok(result.skipped.some(item=>item.id==='source'));
  assert.ok(result.groups.some(group=>group.outputId==='other'&&group.kind==='spline'));
  assert.ok(history.document.entities.some(entity=>entity.id==='source'));assert.ok(history.document.entities.some(entity=>entity.id==='branch-a'));
  history.undo();assert.deepEqual(history.document,before);
});

test('tiny distinct spline/conic endpoints are not silently snapped together',()=>{
  for(const delta of [0,2**-50]){
    const shape=createControlSpline([p(0,0),p(1+delta,0)],1);const history=new History();
    history.execute({type:'add-many',entities:[{...shape,id:'source',layerId:'0'},
      {kind:'arc',id:'arc',layerId:'0',center:p(0,0),radius:1,startAngle:0,sweepAngle:90}]});const before=history.document;
    const result=history.joinEntities('source',['arc']);
    if(delta===0){assert.deepEqual(result.consumedIds,['arc']);assert.equal(history.document.entities.length,1);}
    else{assert.equal(result.changed,false);assert.deepEqual(result.consumedIds,[]);assert.ok(result.skipped.some(s=>s.id==='arc'));assert.equal(history.document,before);}
  }
});

test('conflicting imported planar normals are reported rather than silently chosen',()=>{
  const history=new History();history.execute({type:'add-many',entities:[
    {...createControlSpline([p(0,0),p(1,0)],1),id:'a',layerId:'0',exchange:{fitPoints:[],normalZ:1}},
    {...createControlSpline([p(1,0),p(2,0)],1),id:'b',layerId:'0',exchange:{fitPoints:[],normalZ:-1}},
  ]});const before=history.document;const result=history.joinEntities('a',['b']);
  assert.deepEqual(result.planeNormalConflict,[{id:'a',normalZ:1},{id:'b',normalZ:-1}]);
  const joined=history.document.entities[0];assert.equal(joined.kind,'spline');if(joined.kind==='spline')assert.equal(joined.exchange?.normalZ,undefined);
  history.undo();assert.deepEqual(history.document,before);
});

test('source-less ellipse gaps and closed spline inputs remain unjoined',()=>{
  const closed=createControlSpline([p(0,0),p(2,1),p(3,0),p(0,0)],2,{form:'closed'});
  const history=new History();history.execute({type:'add-many',entities:[
    {kind:'ellipse',id:'a',layerId:'0',center:p(10,0),majorAxis:p(4,0),ratio:.5,startParameter:0,sweepParameter:Math.PI/4},
    {kind:'ellipse',id:'b',layerId:'0',center:p(10,0),majorAxis:p(4,0),ratio:.5,startParameter:Math.PI/2,sweepParameter:Math.PI/4},
    {...closed,id:'closed',layerId:'0'},
  ]});history.execute({type:'rename',name:'Changed'});history.undo();const before=history.document,revision=history.revision;
  const result=history.joinMultiple(['a','b','closed']);assert.equal(result.changed,false);assert.equal(result.groups.length,0);
  assert.equal(history.document,before);assert.equal(history.revision,revision);assert.equal(history.canRedo,true);
});

test('representable translated spline/line join retains both world intervals',()=>{
  for(const base of [0,1e16]){
    const source=createControlSpline([p(base,0),p(base+4,0)],1);const history=new History();
    history.execute({type:'add-many',entities:[{...source,id:'s',layerId:'0'},{kind:'line',id:'line',layerId:'0',start:p(base+4,0),end:p(base+8,0)}]});
    history.joinEntities('s',['line']);const result=history.document.entities[0];assert.equal(result.kind,'spline');if(result.kind!=='spline')throw Error('Expected spline');
    const [a,b]=splineDomain(result);assert.equal(splinePoint(result,a).x,base);assert.equal(splinePoint(result,b).x,base+8);assert.equal(splinePoint(result,(a+b)/2).x,base+4);
  }
});
