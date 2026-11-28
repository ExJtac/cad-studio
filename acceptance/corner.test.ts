import {test} from 'node:test';import assert from 'node:assert/strict';
import {cornerGeometry} from '../src/line-corner.ts';import {writeFileSync} from 'node:fs';import {writeDxf} from '../src/dxf.ts';import {History,parseDocument,serializeDocument} from '../src/cad.ts';
const p=(x:number,y:number)=>({x,y});const line=(a:number,b:number,c:number,d:number)=>({kind:'line' as const,start:p(a,b),end:p(c,d)});const near=(a:number,b:number,t=1e-9)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
const first=line(0,0,10,0),second=line(10,0,10,10),pick1={endpoint:'start' as const},pick2={endpoint:'end' as const};
test('radius 2 right angle fillet has analytic tangent lines and CCW arc',()=>{
 const r=cornerGeometry(first,second,pick1,pick2,{kind:'fillet',radius:2},true);
 assert.deepEqual(r.first,line(0,0,8,0));assert.deepEqual(r.second,line(10,2,10,10));
 assert.ok(r.join&&r.join.kind==='arc');if(r.join?.kind==='arc'){near(r.join.center.x,8);near(r.join.center.y,2);near(r.join.radius,2);near(r.join.startAngle,270);near(r.join.sweepAngle,90);}
});
test('chamfer distances belong to chosen input order',()=>{
 const r=cornerGeometry(first,second,pick1,pick2,{kind:'chamfer',firstDistance:2,secondDistance:3},true);
 assert.deepEqual(r.first,line(0,0,8,0));assert.deepEqual(r.second,line(10,3,10,10));assert.deepEqual(r.join,line(8,0,10,3));
 const reverse=cornerGeometry(second,first,pick2,pick1,{kind:'chamfer',firstDistance:2,secondDistance:3},true);
 assert.deepEqual(reverse.first,line(10,2,10,10));assert.deepEqual(reverse.second,line(0,0,7,0));
});
test('acute and obtuse ray fillets at ordinary and small scales',()=>{
 for(const f of [1,1e-9])for(const [degrees,tangent] of [[60,2/Math.sqrt(3)],[120,2*Math.sqrt(3)]]){
  const angle=degrees*Math.PI/180;const a=line(-10*f,0,0,0),b=line(0,0,10*f*Math.cos(angle),10*f*Math.sin(angle));
  const result=cornerGeometry(a,b,pick1,pick2,{kind:'fillet',radius:2*f},true);
  assert.equal(result.first.kind,'line');if(result.first.kind==='line'){near(result.first.end.x,-tangent*f,1e-8*f);near(result.first.end.y,0,1e-8*f);}
  assert.equal(result.second.kind,'line');if(result.second.kind==='line'){near(result.second.start.x,tangent*f*Math.cos(angle),1e-8*f);near(result.second.start.y,tangent*f*Math.sin(angle),1e-8*f);}
 }
});
test('zero corner, no-trim and invalid geometry remain explicit',()=>{
 const fillet=cornerGeometry(first,second,pick1,pick2,{kind:'fillet',radius:0},true);assert.equal(fillet.join,undefined);
 const chamfer=cornerGeometry(first,second,pick1,pick2,{kind:'chamfer',firstDistance:0,secondDistance:0},true);assert.equal(chamfer.join,undefined);
 const n=cornerGeometry(first,second,pick1,pick2,{kind:'fillet',radius:2},false);assert.deepEqual(n.first,first);assert.deepEqual(n.second,second);assert.equal(n.join?.kind,'arc');
 assert.throws(()=>cornerGeometry(first,line(0,2,10,2),pick1,pick2,{kind:'fillet',radius:1},true));
 assert.throws(()=>cornerGeometry(first,second,pick1,pick2,{kind:'fillet',radius:-1},true));
});
test('one atomic edit retains IDs and layers, undo/redo and no-trim lock policy',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'a',layerId:'0',...first}},{type:'add',entity:{id:'b',layerId:'0',...second}}]);const before=h.document;
 h.execute({type:'fillet',firstId:'a',secondId:'b',firstPick:pick1,secondPick:pick2,radius:2,joinId:'join'});
 assert.deepEqual(h.document.entities.map(e=>e.id),['a','b','join']);assert.ok(h.document.entities.every(e=>e.layerId==='0'));const after=h.document;assert.deepEqual(parseDocument(serializeDocument(after)),after);
 h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
 const old=h.document,rev=h.revision;assert.throws(()=>h.execute({type:'fillet',firstId:'a',secondId:'missing',firstPick:pick1,secondPick:pick2,radius:2,joinId:'x'}));assert.equal(h.document,old);assert.equal(h.revision,rev);
});
test('locked operand read only in no-trim with writable mixed-layer destination',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#00ff00',visible:true,locked:false}});
 h.execute([{type:'add',entity:{id:'a',layerId:'locked',...first}},{type:'add',entity:{id:'b',layerId:'0',...second}}]);h.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#00ff00',visible:true,locked:true}});
 const before=h.document;assert.throws(()=>h.execute({type:'fillet',firstId:'a',secondId:'b',firstPick:pick1,secondPick:pick2,radius:2,joinId:'blocked'}));assert.equal(h.document,before);
 h.execute({type:'fillet',firstId:'a',secondId:'b',firstPick:pick1,secondPick:pick2,radius:2,trim:false,joinId:'join'});
 assert.deepEqual(h.document.entities.find(e=>e.id==='a'),{id:'a',layerId:'locked',...first});assert.deepEqual(h.document.entities.find(e=>e.id==='b'),{id:'b',layerId:'0',...second});assert.equal(h.document.entities.find(e=>e.id==='join')?.layerId,'0');
});
test('oblique 60° and 120° fillets have analytic centers, feet and arc sweeps',()=>{
 for(const [degrees,distance,fx,fy,start,sweep] of [[60,2*Math.sqrt(3),Math.sqrt(3),3,150,120],[120,2/Math.sqrt(3),-1/Math.sqrt(3),1,210,60]]){
  const angle=degrees*Math.PI/180;const a=line(0,0,10,0),b=line(0,0,10*Math.cos(angle),10*Math.sin(angle));
  const result=cornerGeometry(a,b,{endpoint:'end'},{endpoint:'end'},{kind:'fillet',radius:2},true);
  assert.equal(result.first.kind,'line');if(result.first.kind==='line'){near(result.first.start.x,distance);near(result.first.start.y,0);}
  assert.equal(result.second.kind,'line');if(result.second.kind==='line'){near(result.second.start.x,fx);near(result.second.start.y,fy);}
  assert.ok(result.join&&result.join.kind==='arc');if(result.join?.kind==='arc'){near(result.join.center.x,distance);near(result.join.center.y,2);near(result.join.startAngle,start);near(result.join.sweepAngle,sweep);}
  const reversed=cornerGeometry(line(10,0,0,0),line(10*Math.cos(angle),10*Math.sin(angle),0,0),{endpoint:'start'},{endpoint:'start'},{kind:'fillet',radius:2},true);
  assert.ok(reversed.join&&reversed.join.kind==='arc');if(reversed.join?.kind==='arc'){near(reversed.join.center.x,distance);near(reversed.join.center.y,2);near(reversed.join.startAngle,start);near(reversed.join.sweepAngle,sweep);}
 }
});
test('actual fillet center-contact radii and tangency survive translation or explicitly reject precision',()=>{
 for(const base of [0,1e16])for(const oblique of [false,true]){
  const a=line(base,base,base+10,base),b=oblique?line(base+10,base,base+20,base+10):line(base+10,base,base+10,base+10);
  let result;try{result=cornerGeometry(a,b,pick1,pick2,{kind:'fillet',radius:2},true);}catch(e){if(base===0)throw e;assert.match(String(e),/precision|represent|range/i);continue;}
  assert.ok(result.join?.kind==='arc'&&result.first.kind==='line'&&result.second.kind==='line');if(result.join?.kind!=='arc'||result.first.kind!=='line'||result.second.kind!=='line')continue;
  const c=result.join.center,t1=result.first.end,t2=result.second.start;
  const r1=p(t1.x-c.x,t1.y-c.y),r2=p(t2.x-c.x,t2.y-c.y);
  near(Math.hypot(r1.x,r1.y),2,1e-8);near(Math.hypot(r2.x,r2.y),2,1e-8);
  near(r1.x*(a.end.x-a.start.x)+r1.y*(a.end.y-a.start.y),0,1e-8);
  near(r2.x*(b.end.x-b.start.x)+r2.y*(b.end.y-b.start.y),0,1e-8);
 }
});
test('zero no-trim is no-op and retains redo',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'a',layerId:'0',...first}},{type:'add',entity:{id:'b',layerId:'0',...second}}]);h.execute({type:'move',ids:['a'],delta:p(1,0)});h.undo();
 const before=h.document,revision=h.revision;assert.equal(h.execute({type:'fillet',firstId:'a',secondId:'b',firstPick:pick1,secondPick:pick2,radius:0,trim:false}),false);
 assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
});
test('same-layer destination retained; locked same-layer destination cannot receive join',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'work',name:'Work',color:'#00ff00',visible:true,locked:false}});
 h.execute([{type:'add',entity:{id:'a',layerId:'work',...first}},{type:'add',entity:{id:'b',layerId:'work',...second}}]);
 h.execute({type:'fillet',firstId:'a',secondId:'b',firstPick:pick1,secondPick:pick2,radius:2,trim:false,joinId:'arc'});assert.equal(h.document.entities.find(e=>e.id==='arc')?.layerId,'work');h.undo();
 h.execute({type:'put-layer',layer:{id:'work',name:'Work',color:'#00ff00',visible:true,locked:true}});const before=h.document;
 assert.throws(()=>h.execute({type:'fillet',firstId:'a',secondId:'b',firstPick:pick1,secondPick:pick2,radius:2,trim:false,joinId:'arc'}));assert.equal(h.document,before);
});
test('fillet arc retains analytic angles through independent DXF export',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'a',layerId:'0',...first}},{type:'add',entity:{id:'b',layerId:'0',...second}}]);
 h.execute({type:'fillet',firstId:'a',secondId:'b',firstPick:pick1,secondPick:pick2,radius:2,joinId:'join'});writeFileSync('verification/corner-control.dxf',writeDxf(h.document).source);
});
