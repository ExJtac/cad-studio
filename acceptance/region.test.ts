import {test} from 'node:test';import assert from 'node:assert/strict';
import {History} from '../src/cad.ts';import {selectInRegion} from '../src/selection.ts';
const r=(h:History,a:[number,number],b:[number,number],mode:'window'|'crossing')=>selectInRegion(h.document,{x:a[0],y:a[1]},{x:b[0],y:b[1]},mode);
test('window contains, crossing intersects actual line and circle geometry',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'l',layerId:'0',kind:'line',start:{x:-12,y:0},end:{x:12,y:0}}},{type:'add',entity:{id:'c',layerId:'0',kind:'circle',center:{x:0,y:0},radius:10}}]);
 assert.deepEqual(r(h,[-11,-11],[11,11],'window'),['c']);
 assert.deepEqual(r(h,[-1,1],[1,3],'crossing'),[]);
 assert.deepEqual(r(h,[9.5,-0.5],[10.5,0.5],'crossing'),['l','c']);
 assert.deepEqual(r(h,[-13,-11],[13,11],'window'),['l','c']);
});
test('crossing arc bounding-box false positives and tangent contact',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'a',layerId:'0',kind:'arc',center:{x:0,y:0},radius:10,startAngle:0,sweepAngle:90}});
 assert.deepEqual(r(h,[1,1],[3,3],'crossing'),[]);
 assert.deepEqual(r(h,[9.5,-0.5],[10.5,0.5],'crossing'),['a']);
 assert.deepEqual(r(h,[-1,-1],[11,11],'window'),['a']);
});
test('hidden geometry excluded, locked geometry selectable but remains noneditable',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'hidden',name:'Hidden',color:'#00ff00',visible:true,locked:false}});
 h.execute([{type:'add',entity:{id:'visible',layerId:'0',kind:'line',start:{x:0,y:0},end:{x:1,y:1}}},{type:'add',entity:{id:'hidden-line',layerId:'hidden',kind:'line',start:{x:0,y:0},end:{x:1,y:1}}}]);
 h.execute([{type:'put-layer',layer:{id:'hidden',name:'Hidden',color:'#00ff00',visible:false,locked:false}},{type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:true}}]);
 assert.deepEqual(r(h,[-1,-1],[2,2],'window'),['visible']);assert.throws(()=>h.execute({type:'move',ids:['visible'],delta:{x:1,y:0}}));
});
test('crossing text uses ink and leaves glyph hole unselected',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'t',layerId:'0',kind:'text',handedness:1,position:{x:0,y:0},text:'O',height:10,rotation:0,fontId:'noto-sans-regular-5.3.0'}});
 assert.deepEqual(r(h,[5.2,4.8],[5.6,5.2],'crossing'),[]);
 assert.deepEqual(r(h,[0.9,4.8],[1.4,5.2],'crossing'),['t']);
});
test('curve tangent contact selects but an outward gap does not',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'c',layerId:'0',kind:'circle',center:{x:0,y:0},radius:10}});
 assert.deepEqual(r(h,[10,-0.1],[11,0.1],'crossing'),['c']);
 assert.deepEqual(r(h,[10.001,-0.1],[11,0.1],'crossing'),[]);
});
test('rotated text holes, leading whitespace and scale preserve ink selection',()=>{
 const fontId='noto-sans-regular-5.3.0' as const;
 const rotated=new History();rotated.execute({type:'add',entity:{id:'rot',layerId:'0',kind:'text',handedness:1,position:{x:0,y:0},text:'O',height:10,rotation:90,fontId}});
 assert.deepEqual(r(rotated,[-5.2,5.2],[-4.8,5.6],'crossing'),[]);
 assert.deepEqual(r(rotated,[-5.2,0.9],[-4.8,1.4],'crossing'),['rot']);
 const spaced=new History();spaced.execute({type:'add',entity:{id:'s',layerId:'0',kind:'text',handedness:1,position:{x:0,y:0},text:'  O',height:10,rotation:0,fontId}});
 assert.deepEqual(r(spaced,[0.1,4.8],[0.5,5.2],'crossing'),[]);
 for(const factor of [0.01,100]){
  const h=new History();h.execute({type:'add',entity:{id:'o',layerId:'0',kind:'text',handedness:1,position:{x:0,y:0},text:'O',height:10*factor,rotation:0,fontId}});
  assert.deepEqual(r(h,[5.2*factor,4.8*factor],[5.6*factor,5.2*factor],'crossing'),[]);
  assert.deepEqual(r(h,[0.9*factor,4.8*factor],[1.4*factor,5.2*factor],'crossing'),['o']);
 }
});
test('curved glyph exact top tangent intersects and outward gap excludes',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'o',layerId:'0',kind:'text',handedness:1,position:{x:0,y:0},text:'O',height:10,rotation:0,fontId:'noto-sans-regular-5.3.0'}});
 // Independently measured Noto Sans O cap top (font bbox units 725 / capHeight 714).
 const top=725/714*10;
 assert.deepEqual(r(h,[4,top],[7,top+1],'crossing'),['o']);
 assert.deepEqual(r(h,[4,top+0.001],[7,top+1],'crossing'),[]);
});
test('closed unfilled polyline does not select a box in its interior',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'p',layerId:'0',kind:'polyline',closed:true,vertices:[{x:0,y:0},{x:10,y:0},{x:10,y:10},{x:0,y:10}].map(point=>({point,bulge:0}))}});
 assert.deepEqual(r(h,[4,4],[6,6],'crossing'),[]);
 assert.deepEqual(r(h,[-1,4],[1,6],'crossing'),['p']);
});
test('dimension crossing sees arrow fill but excludes empty space within bounds',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'d',layerId:'0',kind:'dimension',mode:'linear',angle:0,start:{x:0,y:0},end:{x:3,y:4},placement:{x:7,y:8},textHeight:2,fontId:'noto-sans-regular-5.3.0'}});
 assert.deepEqual(r(h,[1,2],[1.1,2.1],'crossing'),[]);
 assert.deepEqual(r(h,[0.7,8.16],[0.8,8.2],'crossing'),['d']);
});
