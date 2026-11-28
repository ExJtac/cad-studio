import {test} from 'node:test';
import assert from 'node:assert/strict';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';
import {dimensionLayout} from '../src/dimensions.ts';
import {writeDxf} from '../src/dxf.ts';
const base={kind:'dimension' as const,id:'d',layerId:'0',start:{x:0,y:0},end:{x:3,y:4},placement:{x:0,y:8},textHeight:2,fontId:'noto-sans-regular-5.3.0'};
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
test('3-4-5 dimension measurements and projected line directions',()=>{
 const aligned=dimensionLayout({...base,mode:'aligned'});
 const horizontal=dimensionLayout({...base,mode:'linear',angle:0});
 const vertical=dimensionLayout({...base,mode:'linear',angle:90});
 near(aligned.measurement,5);near(horizontal.measurement,3);near(vertical.measurement,4);
 assert.equal(horizontal.dimensionLine.kind,'segment');assert.equal(vertical.dimensionLine.kind,'segment');near(horizontal.dimensionLine.start.y,horizontal.dimensionLine.end.y);near(vertical.dimensionLine.start.x,vertical.dimensionLine.end.x);
});
test('dimension nonassociative geometry transforms and history',()=>{
 const h=new History();h.execute({type:'add',entity:{...base,mode:'linear',angle:0}});
 h.execute({type:'rotate',ids:['d'],base:{x:0,y:0},angle:90});
 const rotated=h.document.entities[0];assert.equal(rotated.kind,'dimension');
 if(rotated.kind==='dimension'){near(rotated.end.x,-4);near(rotated.end.y,3);near(rotated.angle!,90);near(dimensionLayout(rotated).measurement,3);}
 h.execute({type:'scale',ids:['d'],base:{x:0,y:0},factor:2});
 const scaled=h.document.entities[0];assert.equal(scaled.kind,'dimension');if(scaled.kind==='dimension'){near(dimensionLayout(scaled).measurement,6);near(scaled.textHeight,4);}
 h.undo();assert.deepEqual(h.document.entities[0],rotated);h.undo();
 assert.deepEqual(h.document.entities[0],{...base,mode:'linear',angle:0});
 assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
 const dx=writeDxf(h.document);assert.match(dx.warnings.join(' '),/dimension/i);
});
test('dimensions retain independent measurement when source geometry moves',()=>{
 const h=new History();h.execute([{type:'add',entity:{kind:'line',id:'line',layerId:'0',start:{x:0,y:0},end:{x:3,y:4}}},{type:'add',entity:{...base,mode:'aligned'}}]);
 const before=h.document.entities[1];h.execute({type:'move',ids:['line'],delta:{x:7,y:9}});
 assert.deepEqual(h.document.entities[1],before);
 if(before.kind==='dimension'){near(dimensionLayout(before).measurement,5);assert.equal(dimensionLayout(before).label.text,'5');}
});
