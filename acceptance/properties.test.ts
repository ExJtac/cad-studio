import {test} from 'node:test';import assert from 'node:assert/strict';import {History,serializeDocument,parseDocument} from '../src/cad.ts';
const fontId='noto-sans-regular-5.3.0' as const;
const cases=[
 [{kind:'line',start:{x:0,y:0},end:{x:1,y:1}},{kind:'line',start:{x:2,y:3},end:{x:4,y:5}}],
 [{kind:'polyline',vertices:[{x:0,y:0},{x:1,y:1}].map(point=>({point,bulge:0})),closed:false},{kind:'polyline',vertices:[{x:0,y:0},{x:2,y:0},{x:2,y:3}].map(point=>({point,bulge:0})),closed:true}],
 [{kind:'circle',center:{x:0,y:0},radius:1},{kind:'circle',center:{x:2,y:3},radius:4}],
 [{kind:'arc',center:{x:0,y:0},radius:1,startAngle:0,sweepAngle:90},{kind:'arc',center:{x:2,y:3},radius:4,startAngle:350,sweepAngle:40}],
 [{kind:'text',handedness:1,position:{x:0,y:0},text:'A',height:1,rotation:0,fontId},{kind:'text',handedness:1,position:{x:2,y:3},text:'  Ω  ',height:4,rotation:90,fontId}],
 [{kind:'dimension',mode:'aligned',start:{x:0,y:0},end:{x:3,y:4},placement:{x:0,y:6},textHeight:1,fontId},{kind:'dimension',mode:'linear',angle:90,start:{x:1,y:2},end:{x:4,y:6},placement:{x:7,y:8},textHeight:2,fontId}]
] as const;
const invalid={line:{kind:'line',start:{x:0,y:0},end:{x:0,y:0}},polyline:{kind:'polyline',vertices:[{x:0,y:0},{x:0,y:0}].map(point=>({point,bulge:0})),closed:false},circle:{kind:'circle',center:{x:0,y:0},radius:0},arc:{kind:'arc',center:{x:0,y:0},radius:1,startAngle:0,sweepAngle:0},text:{kind:'text',handedness:1,position:{x:0,y:0},text:'مرحبا',height:1,rotation:0,fontId},dimension:{kind:'dimension',mode:'aligned',start:{x:0,y:0},end:{x:0,y:0},placement:{x:0,y:1},textHeight:1,fontId}} as const;
for(const [before,after] of cases) test(`${before.kind} property edit preserves identity and is atomic, undoable and persistent`,()=>{
 const h=new History();h.execute({type:'add',entity:{id:'target',layerId:'0',...before}});
 h.execute({type:'edit-geometry',id:'target',geometry:after});
 assert.deepEqual(h.document.entities[0],{id:'target',layerId:'0',...after});
 assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
 h.undo();assert.deepEqual(h.document.entities[0],{id:'target',layerId:'0',...before});
 const document=h.document,revision=h.revision;
 assert.throws(()=>h.execute({type:'edit-geometry',id:'target',geometry:invalid[before.kind]}));
 assert.equal(h.document,document);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
 h.redo();assert.deepEqual(h.document.entities[0],{id:'target',layerId:'0',...after});
});
test('no-op geometry edit retains redo and exact source precision',()=>{
 const precise={kind:'line' as const,start:{x:1.234567890123,y:-9.876543210987},end:{x:4.567890123456,y:8.765432109876}};
 const h=new History();h.execute({type:'add',entity:{id:'precise',layerId:'0',...precise}});
 h.execute({type:'move',ids:['precise'],delta:{x:1,y:1}});h.undo();
 assert.equal(h.execute({type:'edit-geometry',id:'precise',geometry:precise}),false);
 assert.equal(h.canRedo,true);assert.equal(h.redo(),true);h.undo();
 assert.deepEqual(h.document.entities[0],{id:'precise',layerId:'0',...precise});
});

test('geometry type mismatch is rejected atomically',()=>{const h=new History();h.execute({type:'add',entity:{id:'l',layerId:'0',kind:'line',start:{x:0,y:0},end:{x:1,y:1}}});const d=h.document;assert.throws(()=>h.execute({type:'edit-geometry',id:'l',geometry:{kind:'circle',center:{x:0,y:0},radius:1}}));assert.equal(h.document,d);});
