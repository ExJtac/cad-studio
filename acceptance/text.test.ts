import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';
import {readDxf,writeDxf} from '../src/dxf.ts';
import {plotSvg,plotPdf} from '../src/plot.ts';
const text={kind:'text',handedness:1 as const,id:'t',layerId:'0',position:{x:2,y:-3},text:'  Café  ',height:10,rotation:90,fontId:'noto-sans-regular-5.3.0'};
test('v2 drawing migrates with geometry, identity and units intact',()=>{
 const source=JSON.parse(readFileSync('acceptance/fixtures/m2-v2.cadstudio','utf8'));
 const d=parseDocument(JSON.stringify(source));assert.equal(d.version,17);
 assert.equal(d.units,'mm');assert.deepEqual(d.layers,source.layers);assert.deepEqual(d.entities,source.entities);
 assert.deepEqual(parseDocument(serializeDocument(d)),d);
});
test('single-line Unicode text retains exact spaces, baseline, cap height and angle',()=>{
 const h=new History();h.execute({type:'add',entity:text});
 assert.deepEqual(parseDocument(serializeDocument(h.document)).entities[0],text);
 const dxf=writeDxf(h.document);writeFileSync('verification/text-control.dxf',dxf.source);
 const input=readDxf(dxf.source);const item=input.document.entities[0];
 assert.equal(item.kind,'text');if(item.kind==='text'){assert.equal(item.text,'  Café  ');assert.equal(item.height,10);assert.equal(item.rotation,90);assert.deepEqual(item.position,{x:2,y:-3});}
});
test('unsupported or multiline text and invalid heights reject atomically',()=>{
 const h=new History();h.execute({type:'add',entity:text});const before=serializeDocument(h.document);
 for(const replacement of [{...text,id:'x',text:'   '},{...text,id:'x',text:'A\nB'},{...text,id:'x',text:'مرحبا'},{...text,id:'x',height:0}]) assert.throws(()=>h.execute({type:'add',entity:replacement}));
 assert.equal(serializeDocument(h.document),before);assert.equal(h.undo(),true);assert.equal(h.document.entities.length,0);
});
test('ezdxf-generated DXF group 1 whitespace is preserved',()=>{
 const result=readDxf(readFileSync('acceptance/fixtures/ezdxf-text.dxf','utf8'));
 const item=result.document.entities[0];assert.equal(item.kind,'text');
 if(item.kind==='text'){assert.equal(item.text,'  Café  ');assert.deepEqual(item.position,{x:2,y:-3});assert.equal(item.height,10);assert.equal(item.rotation,90);}
});
test('DXF control sequences are interpreted or explicitly reported, never silently changed',()=>{
 const base=readFileSync('acceptance/fixtures/ezdxf-text.dxf','utf8');
 // ezdxf emits TEXT group 1 on its own line; replace only that value.
 const replaceText=(value:string)=>base.replace('  Café  \n',`${value}\n`);
 const decoded=readDxf(replaceText('%%d %%p %%c \\U+0041'));
 const e=decoded.document.entities[0];
 if(e?.kind==='text') assert.equal(e.text,'° ± Ø A');
 else { assert.equal(decoded.document.entities.length,0); assert.match(decoded.warnings.join(' '),/Skipped.*TEXT.*control/i); }
 const styled=readDxf(replaceText('%%uUNDER%%u'));
 assert.equal(styled.document.entities.length,0);
 assert.match(styled.warnings.join(' '),/Skipped.*TEXT.*control/i);
});
test('native literal DXF control syntax is not silently reinterpreted on export',()=>{
 for(const literal of ['%%d','\\U+0041']) {
  const h=new History();h.execute({type:'add',entity:{...text,text:literal}});
  const result=writeDxf(h.document);
  const imported=readDxf(result.source);
  const item=imported.document.entities.find(e=>e.kind==='text');
  if(item?.kind==='text') assert.equal(item.text,literal);
  else { assert.equal(imported.document.entities.length,0); assert.match(result.warnings.join(' '),/text was omitted.*control syntax/i); }
 }
});
test('advertised Latin Greek Cyrillic and decomposed accent retain source text and render',async()=>{
 const mixed='A Ω Я e\u0301';const h=new History();h.execute({type:'add',entity:{...text,text:mixed}});
 assert.equal(parseDocument(serializeDocument(h.document)).entities[0].text,mixed);
 const svg=plotSvg(h.document,1);assert.match(svg,/<path\b/);
 const pdf=await plotPdf(h.document,1);assert.ok(pdf.length>500);
});
