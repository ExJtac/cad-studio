import {test} from 'node:test';import assert from 'node:assert/strict';import {writeFileSync} from 'node:fs';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';import {dimensionLayout} from '../src/dimensions.ts';import {layoutText} from '../src/typography.ts';import {writeDxf} from '../src/dxf.ts';
const p=(x:number,y:number)=>({x,y}),v=(x:number,y:number,bulge=0)=>({point:p(x,y),bulge}),near=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`),fontId='noto-sans-regular-5.3.0' as const;
function reflected(shape:any,start:{x:number,y:number},end:{x:number,y:number}){const h=new History();h.execute({type:'add',entity:{id:'s',layerId:'0',...shape}});h.execute({type:'mirror',copies:[{id:'s',newId:'copy'}],axisStart:start,axisEnd:end});return h.document.entities.find(e=>e.id==='copy')!;}
test('x/y/diagonal/translated axes reflect independent analytic line points',()=>{
 const line={kind:'line',start:p(1,2),end:p(3,4)};
 for(const [a,b,expected] of [[p(0,-5),p(0,5),[p(-1,2),p(-3,4)]],[p(-5,0),p(5,0),[p(1,-2),p(3,-4)]],[p(0,0),p(1,1),[p(2,1),p(4,3)]],[p(5,0),p(5,1),[p(9,2),p(7,4)]]] as const){const e=reflected(line,a,b);assert.equal(e.kind,'line');if(e.kind==='line'){near(e.start.x,expected[0].x);near(e.start.y,expected[0].y);near(e.end.x,expected[1].x);near(e.end.y,expected[1].y);}}
});
test('circle and canonical CCW arc reflect center and reverse endpoints',()=>{
 const c=reflected({kind:'circle',center:p(2,3),radius:5},p(0,-1),p(0,1));assert.equal(c.kind,'circle');if(c.kind==='circle'){assert.deepEqual(c.center,p(-2,3));assert.equal(c.radius,5);}
 const a=reflected({kind:'arc',center:p(2,3),radius:5,startAngle:20,sweepAngle:40},p(0,-1),p(0,1));assert.equal(a.kind,'arc');if(a.kind==='arc'){assert.deepEqual(a.center,p(-2,3));near(a.startAngle,120);near(a.sweepAngle,40);assert.equal(a.radius,5);}
});
test('closed/open mixed bulges including dormant negate and double reflection restores geometry',()=>{
 for(const closed of [false,true]){
  const vertices=[v(1,2,1e-8),v(11,2,2),v(11,12,-.75)];const h=new History();h.execute({type:'add',entity:{id:'s',layerId:'0',kind:'polyline',closed,vertices}});
  h.execute({type:'mirror',copies:[{id:'s'}],axisStart:p(0,-1),axisEnd:p(0,1),erase:true});const e=h.document.entities[0];assert.equal(e.kind,'polyline');if(e.kind==='polyline'){assert.deepEqual(e.vertices.map(x=>x.bulge),[-1e-8,-2,.75]);assert.deepEqual(e.vertices.map(x=>x.point),[p(-1,2),p(-11,2),p(-11,12)]);}
  h.execute({type:'mirror',copies:[{id:'s'}],axisStart:p(0,-1),axisEnd:p(0,1),erase:true});assert.deepEqual(h.document.entities[0],{id:'s',layerId:'0',kind:'polyline',closed,vertices});
 }
});
test('dimension measurement and readable text baseline policy are preserved',()=>{
 const dim={kind:'dimension' as const,mode:'linear' as const,angle:30,start:p(0,0),end:p(3,4),placement:p(0,7),textHeight:1,fontId};const e=reflected(dim,p(0,-1),p(0,1));assert.equal(e.kind,'dimension');if(e.kind==='dimension'){near(dimensionLayout(e).measurement,dimensionLayout(dim).measurement);assert.deepEqual(e.end,p(-3,4));if(e.mode==='linear')near(e.angle,150);}
 const t={kind:'text',handedness:1 as const,position:p(2,3),text:'H',height:10,rotation:0,fontId};const advance=layoutText(t).advance;const r=reflected(t,p(0,-1),p(0,1));assert.equal(r.kind,'text');if(r.kind==='text'){near(r.position.x,-2-advance);near(r.position.y,3);near(r.rotation,0);assert.equal(r.text,'H');}
});
test('keep/erase IDs, layers, collisions, axis failure, history and persistence are atomic',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'trade',name:'Trade',color:'#00ff00',visible:true,locked:false}});h.execute({type:'add',entity:{id:'source',layerId:'trade',kind:'line',start:p(1,2),end:p(3,4)}});const before=h.document;
 h.execute({type:'mirror',copies:[{id:'source',newId:'copy'}],axisStart:p(0,-1),axisEnd:p(0,1)});const after=h.document;assert.equal(after.entities.length,2);assert.ok(after.entities.every(e=>e.layerId==='trade'));assert.deepEqual(parseDocument(serializeDocument(after)),after);writeFileSync('verification/mirror-control.dxf',writeDxf(after).source);h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
 for(const command of [{type:'mirror' as const,copies:[{id:'source',newId:'copy'}],axisStart:p(0,0),axisEnd:p(0,1)},{type:'mirror' as const,copies:[{id:'source',newId:'x'}],axisStart:p(0,0),axisEnd:p(0,0)}]){const old=h.document,revision=h.revision;assert.throws(()=>h.execute(command));assert.equal(h.document,old);assert.equal(h.revision,revision);}
 h.execute({type:'mirror',copies:[{id:'source'}],axisStart:p(0,-1),axisEnd:p(0,1),erase:true});assert.ok(h.document.entities.some(e=>e.id==='source'));
});
test('locked/hidden selected entity causes multi-entity operation rollback',()=>{
 for(const hidden of [false,true]){const h=new History();h.execute({type:'put-layer',layer:{id:'l',name:'Locked',color:'#ffffff',visible:true,locked:false}});h.execute([{type:'add',entity:{id:'a',layerId:'0',kind:'line',start:p(1,0),end:p(2,0)}},{type:'add',entity:{id:'b',layerId:'l',kind:'line',start:p(1,1),end:p(2,1)}}]);h.execute({type:'put-layer',layer:{id:'l',name:'Locked',color:'#ffffff',visible:!hidden,locked:!hidden}});const before=h.document;assert.throws(()=>h.execute({type:'mirror',copies:[{id:'a',newId:'x'},{id:'b',newId:'y'}],axisStart:p(0,0),axisEnd:p(0,1)}));assert.equal(h.document,before);}
});
test('x-axis arc and diagonal-axis dimension match independent orientation oracles',()=>{
 const a=reflected({kind:'arc',center:p(2,3),radius:5,startAngle:30,sweepAngle:120},p(-1,0),p(1,0));assert.equal(a.kind,'arc');if(a.kind==='arc'){assert.deepEqual(a.center,p(2,-3));near(a.startAngle,210);near(a.sweepAngle,120);}
 const dim={kind:'dimension',mode:'linear',angle:0,start:p(0,0),end:p(10,0),placement:p(0,3),textHeight:1,fontId};const d=reflected(dim,p(0,0),p(1,1));assert.equal(d.kind,'dimension');if(d.kind==='dimension'){near(dimensionLayout(d).measurement,10);near(d.placement.x,3);near(d.placement.y,0);if(d.mode==='linear')near(d.angle,90);}
});
test('erase reflection unchanged on axis is no-op and preserves redo',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'s',layerId:'0',kind:'line',start:p(0,1),end:p(0,2)}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
 assert.equal(h.execute({type:'mirror',copies:[{id:'s'}],axisStart:p(0,0),axisEnd:p(0,1),erase:true}),false);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
});
test('diagonal axis reflects rotated text and aligned dimension analytically',()=>{
 const t=reflected({kind:'text',handedness:1,position:p(2,3),text:'H',height:10,rotation:30,fontId},p(0,0),p(1,1));assert.equal(t.kind,'text');if(t.kind==='text'){near(t.position.x,3);near(t.position.y,2);near(t.rotation,60);}
 const d=reflected({kind:'dimension',mode:'aligned',start:p(0,0),end:p(3,4),placement:p(0,7),textHeight:1,fontId},p(0,0),p(1,1));assert.equal(d.kind,'dimension');if(d.kind==='dimension'){assert.equal(d.mode,'aligned');near(d.end.x,4);near(d.end.y,3);near(d.placement.x,7);near(d.placement.y,0);near(dimensionLayout(d).measurement,5);}
});
test('export reflected canonical arc and signed/dormant bulges for independent DXF check',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'a',layerId:'0',kind:'arc',center:p(2,3),radius:5,startAngle:20,sweepAngle:40}},{type:'add',entity:{id:'p',layerId:'0',kind:'polyline',closed:false,vertices:[v(1,2,1),v(11,2,-2),v(11,12,.75)]}}]);
 h.execute({type:'mirror',copies:[{id:'a',newId:'ac'},{id:'p',newId:'pc'}],axisStart:p(0,-1),axisEnd:p(0,1)});writeFileSync('verification/mirror-curves-control.dxf',writeDxf(h.document).source);
});
