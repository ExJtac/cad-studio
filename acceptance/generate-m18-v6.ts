// Refuse to replace the legacy fixture unless the exact M18 producer is present.
import {readFileSync,writeFileSync} from 'node:fs';import {createHash} from 'node:crypto';import assert from 'node:assert/strict';import {History,parseDocument,serializeDocument} from '../src/cad.ts';
assert.equal(createHash('sha256').update(readFileSync('src/cad.ts')).digest('hex'),'83b578bc2db51c123872fe2b0088ff25c09f50e5026a2cbcff487ac287ccf2c3','refusing to replace fixture with different producer');
const h=new History(parseDocument(readFileSync('acceptance/fixtures/m17-produced-v5.cadstudio','utf8')));
h.execute([{type:'add',entity:{id:'ellipse',layerId:'trade',kind:'ellipse',center:{x:2,y:3},majorAxis:{x:6,y:8},ratio:.5,startParameter:0,sweepParameter:2*Math.PI}},{type:'add',entity:{id:'elliptical-arc',layerId:'trade',kind:'ellipse',center:{x:2,y:3},majorAxis:{x:6,y:8},ratio:.5,startParameter:5.5,sweepParameter:2*Math.PI-5.5+.8}}]);
h.execute({type:'define-block',blockId:'oval',name:'Oval',basePoint:{x:2,y:3},sourceIds:['elliptical-arc']});h.execute({type:'add',entity:{id:'oval-insert',layerId:'trade',kind:'insert',blockId:'oval',position:{x:40,y:50},rotation:90,scale:2}});
const source=serializeDocument(h.document);assert.equal(JSON.parse(source).version,6,'refusing to write non-v6 fixture');writeFileSync('acceptance/fixtures/m18-produced-v6.cadstudio',source);
