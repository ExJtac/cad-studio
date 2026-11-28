// Generate only while production source exactly matches M10 commit 0c5108b.
import {writeFileSync} from 'node:fs';import {execFileSync} from 'node:child_process';import {History,createDocument,serializeDocument} from '../src/cad.ts';
execFileSync('git',['diff','--quiet','0c5108b','--','src']);
const v=(x:number,y:number,bulge=0)=>({point:{x,y},bulge});const h=new History(createDocument('M10 produced','mm'));
h.execute([{type:'add',entity:{id:'L',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0),v(10,0),v(10,10,.75)]}},{type:'add',entity:{id:'square',layerId:'0',kind:'polyline',closed:true,vertices:[v(0,0),v(10,0),v(10,10),v(0,10)]}}]);
h.applyPolylineCorners('L',{kind:'fillet',radius:2},2,true,()=> 'unused');h.applyPolylineCorners('square',{kind:'fillet',radius:2},'all',true,()=> 'unused');writeFileSync('acceptance/fixtures/m10-produced-v4.cadstudio',serializeDocument(h.document));
