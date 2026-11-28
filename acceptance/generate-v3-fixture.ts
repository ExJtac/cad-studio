// Generated from the M7 v3 production serializer before the next schema migration.
import {writeFileSync} from 'node:fs';import assert from 'node:assert/strict';import {History,createDocument,serializeDocument} from '../src/cad.ts';
const h=new History(createDocument('Six kinds','in'));h.execute({type:'put-layer',layer:{id:'trade',name:'Trade',color:'#123456',visible:true,locked:false}});h.execute({type:'activate-layer',id:'trade'});
const common={layerId:'trade'};
h.execute([{type:'add',entity:{...common,id:'line',kind:'line',start:{x:-1,y:2},end:{x:3,y:4}}},{type:'add',entity:{...common,id:'poly',kind:'polyline',points:[{x:0,y:0},{x:5,y:0},{x:5,y:3}],closed:true}},{type:'add',entity:{...common,id:'circle',kind:'circle',center:{x:8,y:9},radius:2}},{type:'add',entity:{...common,id:'arc',kind:'arc',center:{x:2,y:3},radius:5,startAngle:350,sweepAngle:40}},{type:'add',entity:{...common,id:'text',kind:'text',position:{x:1,y:2},text:'  Café Ω  ',height:1,rotation:90,fontId:'noto-sans-regular-5.3.0'}},{type:'add',entity:{...common,id:'dim',kind:'dimension',mode:'linear',angle:90,start:{x:0,y:0},end:{x:3,y:4},placement:{x:7,y:8},textHeight:1,fontId:'noto-sans-regular-5.3.0'}}]);
const source=serializeDocument(h.document);assert.equal(JSON.parse(source).version,3,'refusing to replace v3 fixture with another version');
writeFileSync('acceptance/fixtures/m7-v3.cadstudio',source);
