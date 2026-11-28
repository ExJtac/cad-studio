import {test} from 'node:test';import assert from 'node:assert/strict';
import {History,serializeDocument,parseDocument} from '../src/cad.ts';import {writeFileSync} from 'node:fs';import {writeDxf} from '../src/dxf.ts';import {trimGeometry,extendGeometry} from '../src/edge-edits.ts';
const line=(x1:number,y1:number,x2:number,y2:number)=>({kind:'line' as const,start:{x:x1,y:y1},end:{x:x2,y:y2}});
const near=(a:number,b:number,tol=1e-9)=>assert.ok(Math.abs(a-b)<=tol,`${a} != ${b}`);
test('line middle trim keeps both analytic survivors at ordinary and tiny scales',()=>{
 for(const f of [1,1e-9]){
  const result=trimGeometry(line(0,0,10*f,0),[line(3*f,-2*f,3*f,2*f),line(7*f,-2*f,7*f,2*f)],{x:5*f,y:0});
  assert.equal(result.length,2);for(const s of result)assert.equal(s.kind,'line');
  if(result[0].kind==='line'&&result[1].kind==='line'){near(result[0].start.x,0,1e-20);near(result[0].end.x,3*f,f*1e-12);near(result[1].start.x,7*f,f*1e-12);near(result[1].end.x,10*f,f*1e-12);}
 }
});
test('arc interval trimming and circle complement preserve CCW ordering',()=>{
 const arc={kind:'arc' as const,center:{x:0,y:0},radius:10,startAngle:0,sweepAngle:180};
 const cuts=[line(5,0,5,20),line(-5,0,-5,20)];
 const result=trimGeometry(arc,cuts,{x:0,y:10});assert.equal(result.length,2);
 if(result[0].kind==='arc'&&result[1].kind==='arc'){near(result[0].startAngle,0);near(result[0].sweepAngle,60);near(result[1].startAngle,120);near(result[1].sweepAngle,60);}else assert.fail('expected arcs');
 const circle=trimGeometry({kind:'circle',center:{x:0,y:0},radius:10},cuts,{x:0,y:10});assert.equal(circle.length,1);
 if(circle[0].kind==='arc'){near(circle[0].startAngle,120);near(circle[0].sweepAngle,300);}else assert.fail('expected complementary arc');
});
test('extend uses nearest forward finite edge and rejects behind, no hit, coincidence and exact cut',()=>{
 const t=line(0,0,4,0);assert.deepEqual(extendGeometry(t,[line(7,-2,7,2),line(9,-2,9,2)],'end'),line(0,0,7,0));
 for(const b of [[line(7,1,7,3)],[line(-2,-2,-2,2)],[line(1,0,9,0)]]) assert.throws(()=>extendGeometry(t,b,'end'));
 assert.throws(()=>trimGeometry(line(0,0,10,0),[line(3,-2,3,2)],{x:3,y:0}));
 const a=extendGeometry({kind:'arc',center:{x:0,y:0},radius:10,startAngle:0,sweepAngle:45},[line(0,0,0,20)],'end');
 if(a.kind==='arc'){near(a.startAngle,0);near(a.sweepAngle,90);}else assert.fail('expected arc');
});
test('split identity, locked boundary, failure rollback, undo/redo and native roundtrip',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:false}});
 h.execute([{type:'add',entity:{id:'target',layerId:'0',...line(0,0,10,0)}},{type:'add',entity:{id:'a',layerId:'locked',...line(3,-2,3,2)}},{type:'add',entity:{id:'b',layerId:'locked',...line(7,-2,7,2)}}]);
 h.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:true}});
 const original=h.document;h.execute({type:'trim',targetId:'target',boundaryIds:['a','b'],pick:{x:5,y:0},splitId:'split'});
 const t=h.document.entities.find(e=>e.id==='target'),s=h.document.entities.find(e=>e.id==='split');assert.deepEqual(t,{id:'target',layerId:'0',...line(0,0,3,0)});assert.deepEqual(s,{id:'split',layerId:'0',...line(7,0,10,0)});
 const edited=h.document;assert.deepEqual(parseDocument(serializeDocument(edited)),edited);
 assert.throws(()=>h.execute({type:'trim',targetId:'a',boundaryIds:['target'],pick:{x:3,y:0},splitId:'bad'}));assert.equal(h.document,edited);
 h.undo();assert.deepEqual(h.document,original);h.redo();assert.deepEqual(h.document,edited);
});
test('independent line-circle and circle-circle intersection oracles',()=>{
 const c={kind:'circle' as const,center:{x:0,y:0},radius:5};
 const parts=trimGeometry(line(-10,0,10,0),[c],{x:0,y:0});
 assert.deepEqual(parts,[line(-10,0,-5,0),line(5,0,10,0)]);
 const complement=trimGeometry(c,[{kind:'circle',center:{x:6,y:0},radius:5}],{x:5,y:0});
 assert.equal(complement.length,1);if(complement[0].kind==='arc'){near(complement[0].startAngle,53.13010235415598);near(complement[0].sweepAngle,253.73979529168804);}else assert.fail('expected arc');
 const extended=extendGeometry({kind:'arc',center:{x:0,y:0},radius:10,startAngle:0,sweepAngle:90},[line(-5,1,-5,20)],'end');
 if(extended.kind==='arc'){near(extended.startAngle,0);near(extended.sweepAngle,120);}else assert.fail('expected arc');
});
test('disjoint collinear finite edge does not block a valid cut',()=>{
 assert.deepEqual(trimGeometry(line(0,0,10,0),[line(5,-1,5,1),line(20,0,30,0)],{x:2,y:0}),[line(5,0,10,0)]);
});
test('representably disjoint line-circle is not fabricated as tangent',()=>{
 const boundary={kind:'circle' as const,center:{x:0,y:0},radius:1};
 assert.throws(()=>trimGeometry(line(-2,1.000000000000001,2,1.000000000000001),[boundary],{x:-1,y:1.000000000000001}));
 assert.throws(()=>trimGeometry(line(-2,1.001,2,1.001),[boundary],{x:-1,y:1.001}));
 const tangent=trimGeometry(line(-2,1,2,1),[boundary],{x:-1,y:1});
 assert.equal(tangent.length,1);if(tangent[0].kind==='line'){near(tangent[0].start.x,0);near(tangent[0].end.x,2);}else assert.fail('expected line');
});
test('trimmed circle angle facts survive native and DXF export',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'target',layerId:'0',kind:'circle',center:{x:0,y:0},radius:5}},{type:'add',entity:{id:'cut',layerId:'0',kind:'circle',center:{x:6,y:0},radius:5}}]);
 h.execute({type:'trim',targetId:'target',boundaryIds:['cut'],pick:{x:5,y:0}});
 const d=parseDocument(serializeDocument(h.document));const a=d.entities.find(e=>e.id==='target');assert.equal(a?.kind,'arc');
 if(a?.kind==='arc'){near(a.startAngle,53.13010235415598);near(a.sweepAngle,253.73979529168804);}
 writeFileSync('verification/trim-circle-control.dxf',writeDxf(d).source);
});
test('rotated exact tangency and close interior intersections remain distinct',()=>{
 const circle={kind:'circle' as const,center:{x:0,y:0},radius:5};
 const tangent=trimGeometry(line(-1,7,7,1),[circle],{x:0,y:6.25});
 assert.equal(tangent.length,1);if(tangent[0].kind==='line'){near(tangent[0].start.x,3);near(tangent[0].start.y,4);}else assert.fail('expected line');
 const nearInside=trimGeometry(line(-2,0.999999999999999,2,0.999999999999999),[{kind:'circle',center:{x:0,y:0},radius:1}],{x:0,y:0.999999999999999});
 assert.equal(nearInside.length,2);
 // Python Decimal.from_float(y), precision 80: sqrt(1-y²)=4.4703483581542957583e-8.
 if(nearInside[0].kind==='line'&&nearInside[1].kind==='line'){near(nearInside[0].end.x,-4.4703483581542957583e-8,1e-20);near(nearInside[1].start.x,4.4703483581542957583e-8,1e-20);}else assert.fail('expected lines');
});

test('arc trim orders intersections across 0 degrees',()=>{
 const a={kind:'arc' as const,center:{x:0,y:0},radius:10,startAngle:350,sweepAngle:40};
 const theta=20*Math.PI/180;
 const cuts=[line(0,0,20,0),line(0,0,20*Math.cos(theta),20*Math.sin(theta))];
 const result=trimGeometry(a,cuts,{x:10*Math.cos(10*Math.PI/180),y:10*Math.sin(10*Math.PI/180)});
 assert.equal(result.length,2);if(result[0].kind==='arc'&&result[1].kind==='arc'){near(result[0].startAngle,350);near(result[0].sweepAngle,10);near(result[1].startAngle,20);near(result[1].sweepAngle,10);}else assert.fail('expected arcs');
});
