// Independent analytic v4 rounded shapes, created before M11 migration or editing.
import {writeFileSync} from 'node:fs';import assert from 'node:assert/strict';import {History,createDocument,serializeDocument} from '../src/cad.ts';
const v=(x:number,y:number,bulge=0)=>({point:{x,y},bulge});const b=Math.SQRT2-1;const h=new History(createDocument('Rounded fixture','mm'));
h.execute([{type:'add',entity:{id:'rounded-L',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0),v(8,0,b),v(10,2),v(10,10,.75)]}},{type:'add',entity:{id:'rounded-square',layerId:'0',kind:'polyline',closed:true,vertices:[v(2,0),v(8,0,b),v(10,2),v(10,8,b),v(8,10),v(2,10,b),v(0,8),v(0,2,b)]}}]);
const source=serializeDocument(h.document);assert.equal(JSON.parse(source).version,4,'refusing to replace v4 fixture with another version');writeFileSync('acceptance/fixtures/m10-rounded-v4.cadstudio',source);
