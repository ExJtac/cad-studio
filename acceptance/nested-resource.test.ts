import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDocument, History, parseDocument} from '../src/cad.ts';
import {selectInRegion} from '../src/selection.ts';

const p = (x:number,y:number) => ({x,y});
const ref = (id:string,blockId:string) => ({kind:'insert',handedness:1,id,layerId:'0',blockId,position:p(0,0),rotation:0,scale:1});
const line = {kind:'line',id:'line',layerId:'0',start:p(0,0),end:p(2,0)};
function source(depth:number, fanout:number) {
 const d = structuredClone(createDocument('Nested resource','mm')) as any;
 d.version = 8; d.mirrorText = false; delete d.solids;
 d.blocks = Array.from({length:depth},(_,i)=>({id:`b${i}`,name:`B${i}`,basePoint:p(0,0),entities:i===depth-1?[line]:Array.from({length:fanout},(_,j)=>ref(`r${j}`,`b${i+1}`))}));
 d.entities = [];
 return d;
}
const parse = (d:unknown) => parseDocument(JSON.stringify(d));

test('unreferenced direct and indirect cycles and missing nested definitions reject',()=>{
 const direct=source(1,1); direct.blocks[0].entities=[ref('self','b0')];
 const indirect=source(3,1); indirect.blocks[2].entities=[ref('back','b0')];
 const missing=source(2,1); missing.blocks[1].entities=[ref('missing','absent')];
 for(const d of [direct,indirect,missing]) assert.throws(()=>parse(d),/cycle|circular|missing|reference|definition/i);
});

test('deep acyclic nested definitions resolve without arbitrary depth cap',()=>{
 const d=source(96,1);d.entities=[ref('top','b0')];const h=new History(parse(d));
 assert.deepEqual(selectInRegion(h.document,p(.9,-.1),p(1.1,.1),'crossing'),['top']);
});

test('fanout admission refuses atomically before projection while retaining redo',()=>{
 // More than 2^14 leaves alone exceed 64 MiB at 8192 bytes each.
 // Definitions alone are valid and do not expand until referenced.
 const d=source(15,2);const h=new History(parse(d));h.execute({type:'rename',name:'Changed'});h.undo();
 const before=h.document,revision=h.revision;
 assert.throws(()=>h.execute({type:'add',entity:ref('top','b0')} as any),/budget|limit|resource|complex|64|projection/i);
 assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
 h.redo();assert.equal(h.document.name,'Changed');
});

test('foreground projections reflect undo, redo and rejected edits',()=>{
 const d=source(2,1);d.entities=[ref('top','b0')];const h=new History(parse(d));
 const selected=()=>selectInRegion(h.document,p(.9,-.1),p(1.1,.1),'crossing');
 assert.deepEqual(selected(),['top']);h.execute({type:'move',ids:['top'],delta:p(20,0)});
 assert.deepEqual(selected(),[]);h.undo();assert.deepEqual(selected(),['top']);h.redo();assert.deepEqual(selected(),[]);
 const before=h.document;assert.throws(()=>h.execute({type:'add',entity:ref('bad','missing')} as any));assert.equal(h.document,before);assert.deepEqual(selected(),[]);
});
