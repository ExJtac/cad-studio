// Guard the legacy fixture against replacement by a different native producer.
import {readFileSync,writeFileSync} from 'node:fs';import {createHash} from 'node:crypto';import assert from 'node:assert/strict';import {History,parseDocument,serializeDocument} from '../src/cad.ts';
assert.equal(createHash('sha256').update(readFileSync('src/cad.ts')).digest('hex'),'2adb496d1b05674b1b03a1e77e68718d6161b109341837650cb6333f3cc9894a','refusing to replace fixture with different producer');
const h=new History(parseDocument(readFileSync('acceptance/fixtures/m18-produced-v6.cadstudio','utf8')));
h.execute({type:'define-block',blockId:'nested',name:'Nested ellipse and text',basePoint:{x:0,y:0},sourceIds:['oval-insert','text']});
h.execute({type:'add',entity:{id:'nested-insert',layerId:'trade',kind:'insert',blockId:'nested',position:{x:100,y:200},rotation:33.5,scale:1.25}});
const source=serializeDocument(h.document);const d=JSON.parse(source);assert.equal(d.version,7);assert.ok(d.blocks.find((b:any)=>b.id==='nested').entities.some((e:any)=>e.kind==='insert'));assert.equal(new Set(d.entities.filter((e:any)=>e.kind!=='insert').map((e:any)=>e.kind)).size,7);writeFileSync('acceptance/fixtures/m19-produced-v7.cadstudio',source);
