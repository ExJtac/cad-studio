import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync,writeFileSync} from 'node:fs';
import {History,createDocument,parseDocument,serializeDocument} from '../src/cad.ts';import {selectInRegion} from '../src/selection.ts';import {readDxf,writeDxf} from '../src/dxf.ts';import {plotSvg,plotPdf} from '../src/plot.ts';
const p=(x:number,y:number)=>({x,y}),near=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
function setup(){const h=new History(createDocument('Blocks','mm'));h.execute([{type:'put-layer',layer:{id:'use',name:'Use',color:'#ff0000',visible:true,locked:false}},{type:'put-layer',layer:{id:'parts',name:'Parts',color:'#00ff00',visible:true,locked:false}}]);h.execute({type:'activate-layer',id:'use'});
 h.execute([{type:'add',entity:{id:'line',layerId:'0',kind:'line',start:p(10,20),end:p(12,20)}},{type:'add',entity:{id:'circle',layerId:'parts',kind:'circle',center:p(10,21),radius:.5}}]);
 h.execute({type:'define-block',blockId:'valve',name:'Valve',basePoint:p(10,20),sourceIds:['line','circle'],instanceId:'one'});
 h.execute({type:'add',entity:{id:'two',layerId:'use',kind:'insert',handedness:1,blockId:'valve',position:p(100,200),rotation:90,scale:2}});return h;}
test('v4 producer fixture migrates exactly to v5 with empty definitions',()=>{
 const source=JSON.parse(readFileSync('acceptance/fixtures/m16-produced-v4.cadstudio','utf8'));const d=parseDocument(JSON.stringify(source));assert.equal(d.version,20);assert.deepEqual(d.blocks,[]);assert.equal(d.units,source.units);assert.deepEqual(d.layers,source.layers);assert.deepEqual(d.entities,source.entities.map((e:any)=>e.kind==='text'||e.kind==='insert'?{...e,handedness:1}:e));
});
test('shared definition projects base-point transform and scoped layers; explode one preserves other instance',()=>{
 const h=setup();assert.equal(h.document.blocks.length,1);assert.equal(h.document.blocks[0].id,'valve');assert.equal(h.document.entities.filter(e=>e.kind==='insert').length,2);
 assert.deepEqual(selectInRegion(h.document,p(99.9,201),p(100.1,203),'crossing'),['two']);
 const before=h.document;let i=0;const result=h.explodeEntities(['two'],()=>`piece-${++i}`);assert.equal(result.changed,true);assert.equal(result.pieceIds.length,2);
 const line=h.document.entities.find(e=>e.id==='piece-1'),circle=h.document.entities.find(e=>e.id==='piece-2');assert.equal(line?.kind,'line');if(line?.kind==='line'){assert.equal(line.layerId,'use');near(line.start.x,100);near(line.start.y,200);near(line.end.x,100);near(line.end.y,204);}
 assert.equal(circle?.kind,'circle');if(circle?.kind==='circle'){assert.equal(circle.layerId,'parts');near(circle.center.x,98);near(circle.center.y,200);near(circle.radius,1);}
 assert.ok(h.document.entities.some(e=>e.id==='one'&&e.kind==='insert'));const after=h.document;assert.deepEqual(parseDocument(serializeDocument(after)),after);h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
});
test('redefine updates all references without consuming sources; locked affected instance aborts all',()=>{
 const h=setup();h.execute({type:'add',entity:{id:'replacement',layerId:'0',kind:'line',start:p(10,20),end:p(13,20)}});h.execute({type:'put-layer',layer:{id:'use',name:'Use',color:'#ff0000',visible:true,locked:true}});const before=h.document,revision=h.revision;
 assert.throws(()=>h.execute({type:'redefine-block',blockId:'valve',basePoint:p(10,20),sourceIds:['replacement']}));assert.equal(h.document,before);assert.equal(h.revision,revision);
 h.execute({type:'put-layer',layer:{id:'use',name:'Use',color:'#ff0000',visible:true,locked:false}});h.execute({type:'redefine-block',blockId:'valve',basePoint:p(10,20),sourceIds:['replacement']});assert.ok(h.document.entities.some(e=>e.id==='replacement'));assert.equal(h.document.blocks[0].id,'valve');assert.equal(h.document.blocks[0].entities.length,1);
 let n=0;h.explodeEntities(['two'],()=>`p${++n}`);const e=h.document.entities.find(e=>e.id==='p1');assert.equal(e?.kind,'line');if(e?.kind==='line'){near(e.end.x,100);near(e.end.y,206);}
});
test('hidden instance gates selection; locked effective output layer aborts explode',()=>{
 const h=setup();h.execute({type:'put-layer',layer:{id:'use',name:'Use',color:'#ff0000',visible:false,locked:false}});assert.deepEqual(selectInRegion(h.document,p(99.9,201),p(100.1,203),'crossing'),[]);
 h.execute({type:'put-layer',layer:{id:'use',name:'Use',color:'#ff0000',visible:true,locked:false}});assert.deepEqual(selectInRegion(h.document,p(98.9,199.9),p(99.1,200.1),'crossing'),['two']);h.execute({type:'put-layer',layer:{id:'parts',name:'Parts',color:'#00ff00',visible:false,locked:false}});assert.deepEqual(selectInRegion(h.document,p(98.9,199.9),p(99.1,200.1),'crossing'),[]);h.execute({type:'put-layer',layer:{id:'parts',name:'Parts',color:'#00ff00',visible:true,locked:true}});const before=h.document,revision=h.revision;let n=0;assert.throws(()=>h.explodeEntities(['two'],()=>`p${++n}`));assert.equal(h.document,before);assert.equal(h.revision,revision);
});
test('v5 missing block reference and nested inserts reject atomically',()=>{
 const h=setup(),source=JSON.parse(serializeDocument(h.document));const missing=structuredClone(source);missing.entities[0].blockId='missing';assert.throws(()=>parseDocument(JSON.stringify(missing)));
 const nested=structuredClone(source);nested.version=6;nested.blocks[0].entities.push({...nested.entities[0],id:'nested'});assert.throws(()=>parseDocument(JSON.stringify(nested)));
});
test('independent ezdxf fixture imports one shared definition and two transforms',()=>{
 const r=readDxf(readFileSync('acceptance/fixtures/ezdxf-block.dxf','utf8'));assert.equal(r.document.blocks.length,1);const block=r.document.blocks[0];assert.equal(block.name,'Valve');assert.deepEqual(block.basePoint,p(10,20));assert.equal(block.entities.length,2);
 const inserts=r.document.entities.filter(e=>e.kind==='insert');assert.equal(inserts.length,2);assert.ok(inserts.every(e=>e.blockId===block.id));assert.ok(inserts.some(e=>e.position.x===100&&e.position.y===200&&e.rotation===90&&e.scale===2));
 writeFileSync('verification/block-control.dxf',writeDxf(r.document).source);
});
test('member IDs are scoped by definition and invalid scale rejected',()=>{
 const h=setup(),source=JSON.parse(serializeDocument(h.document));const extra=structuredClone(source.blocks[0]);extra.id='other';extra.name='Other';source.blocks.push(extra);
 const parsed=parseDocument(JSON.stringify(source));assert.equal(parsed.blocks.length,2);assert.equal(parsed.blocks[0].entities[0].id,parsed.blocks[1].entities[0].id);
 source.entities[0].scale=0;assert.throws(()=>parseDocument(JSON.stringify(source)));
});
test('unsupported block member cannot be silently exported as partial block',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'line',layerId:'0',kind:'line',start:p(0,0),end:p(10,0)}},{type:'add',entity:{id:'dim',layerId:'0',kind:'dimension',mode:'aligned',start:p(0,0),end:p(3,4),placement:p(0,8),textHeight:1,fontId:'noto-sans-regular-5.3.0'}}]);
 h.execute({type:'define-block',blockId:'bad',name:'Bad',basePoint:p(0,0),sourceIds:['line','dim'],instanceId:'insert'});
 const result=writeDxf(h.document);assert.match(result.warnings.join(' '),/block|definition/i);assert.match(result.warnings.join(' '),/omit|skip|unsupported/i);writeFileSync('verification/block-unsupported.dxf',result.source);
});
test('scaled rotated block plot has analytic physical line length and dimensions',async()=>{
 const h=setup();h.execute({type:'delete',ids:['one']});const svg=plotSvg(h.document,1);assert.match(svg,/width="23mm" height="25mm"/);assert.match(svg,/<polyline points="13,14 13,10"/);
 const pdf=await plotPdf(h.document,1);writeFileSync('verification/block-plot.pdf',pdf);writeFileSync('verification/block-plot.svg',svg);
});
test('two instances of one base(5,7) definition project independent 90°×2 and 0°×0.5 facts',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'line',layerId:'0',kind:'line',start:p(5,7),end:p(9,7)}},{type:'add',entity:{id:'circle',layerId:'0',kind:'circle',center:p(7,9),radius:1}}]);h.execute({type:'define-block',blockId:'def',name:'Valve',basePoint:p(5,7),sourceIds:['line','circle']});
 h.execute([{type:'add',entity:{id:'a',layerId:'0',kind:'insert',handedness:1,blockId:'def',position:p(100,200),rotation:90,scale:2}},{type:'add',entity:{id:'b',layerId:'0',kind:'insert',handedness:1,blockId:'def',position:p(-10,0),rotation:0,scale:.5}}]);let n=0;const result=h.explodeEntities(['a','b'],()=>`q${++n}`);assert.equal(result.pieceIds.length,4);
 const [l1,c1,l2,c2]=result.pieceIds.map(id=>h.document.entities.find(e=>e.id===id));assert.ok(l1?.kind==='line'&&c1?.kind==='circle'&&l2?.kind==='line'&&c2?.kind==='circle');
 if(l1?.kind==='line'&&c1?.kind==='circle'&&l2?.kind==='line'&&c2?.kind==='circle'){near(l1.end.x,100);near(l1.end.y,208);near(c1.center.x,96);near(c1.center.y,204);near(c1.radius,2);near(l2.end.x,-8);near(l2.end.y,0);near(c2.center.x,-9);near(c2.center.y,1);near(c2.radius,.5);}
});
test('insert transform refuses silently distorted large-coordinate line/circle and preserves history',()=>{
 for(const [bad,good] of [
  [{kind:'line',start:p(0,0),end:p(3,0)},{kind:'line',start:p(0,0),end:p(4,0)}],
  [{kind:'circle',center:p(0,0),radius:1},{kind:'circle',center:p(0,0),radius:4}]
 ] as const){
  const h=new History();h.execute({type:'add',entity:{id:'member',layerId:'0',...bad}});h.execute({type:'define-block',blockId:'def',name:'Part',basePoint:p(0,0),sourceIds:['member']});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
  assert.throws(()=>h.execute({type:'add',entity:{id:'bad',layerId:'0',kind:'insert',handedness:1,blockId:'def',position:p(1e16,0),rotation:0,scale:1}}),/precision|represent|distort/i);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
  const c=new History();c.execute({type:'add',entity:{id:'member',layerId:'0',...good}});c.execute({type:'define-block',blockId:'def',name:'Part',basePoint:p(0,0),sourceIds:['member']});c.execute({type:'add',entity:{id:'ok',layerId:'0',kind:'insert',handedness:1,blockId:'def',position:p(1e16,0),rotation:0,scale:1}});let i=0;c.explodeEntities(['ok'],()=>`part-${++i}`);const out=c.document.entities.find(e=>e.id==='part-1');if(out?.kind==='line')assert.equal(out.end.x-out.start.x,4);else if(out?.kind==='circle')assert.equal(out.radius,4);else assert.fail('expected representable primitive');
 }
});
test('unsupported imported block definition omits every dependent insert; nonuniform insert is reported',()=>{
 const source=readFileSync('acceptance/fixtures/ezdxf-block-spline.dxf','utf8');const supported=readDxf(source);assert.ok(supported.document.blocks.find(b=>b.name==='Bad')?.entities.some(e=>e.kind==='spline'));assert.equal(supported.document.entities.filter(e=>e.kind==='insert').length,3);
 const r=readDxf(source.replace(/(\r?\n)SPLINE(\r?\n)/,'$1HELIX$2'));
 assert.ok(r.document.blocks.some(b=>b.name==='Good'));assert.ok(!r.document.blocks.some(b=>b.name==='Bad'));assert.ok(r.document.blocks.some(b=>b.name==='Nested'));
 const inserts=r.document.entities.filter(e=>e.kind==='insert');assert.equal(inserts.length,2);assert.ok(r.document.entities.some(e=>e.kind==='line'));
 const warning=r.warnings.join(' ');assert.match(warning,/Bad/i);assert.match(warning,/unsupported|skip|omit/i);assert.match(warning,/non.uniform|scale/i);
});
test('insert refuses collapse of inter-member spacing and accepts representable separation',()=>{
 for(const separation of [1,4]){
  const h=new History();h.execute([{type:'add',entity:{id:'a',layerId:'0',kind:'circle',center:p(0,0),radius:4}},{type:'add',entity:{id:'b',layerId:'0',kind:'circle',center:p(separation,0),radius:4}}]);h.execute({type:'define-block',blockId:'def',name:'Pair',basePoint:p(0,0),sourceIds:['a','b']});
  if(separation===1){const normal=new History(h.document);normal.execute({type:'add',entity:{id:'normal',layerId:'0',kind:'insert',handedness:1,blockId:'def',position:p(100,0),rotation:0,scale:1}});let n=0;normal.explodeEntities(['normal'],()=>`n${++n}`);const [a,b]=['n1','n2'].map(id=>normal.document.entities.find(e=>e.id===id));assert.ok(a?.kind==='circle'&&b?.kind==='circle');assert.equal(b.center.x-a.center.x,1);
   const before=h.document;assert.throws(()=>h.execute({type:'add',entity:{id:'bad',layerId:'0',kind:'insert',handedness:1,blockId:'def',position:p(1e16,0),rotation:0,scale:1}}),/precision|represent|distort/i);assert.equal(h.document,before);
  }else{h.execute({type:'add',entity:{id:'good',layerId:'0',kind:'insert',handedness:1,blockId:'def',position:p(1e16,0),rotation:0,scale:1}});let n=0;h.explodeEntities(['good'],()=>`q${++n}`);const [a,b]=['q1','q2'].map(id=>h.document.entities.find(e=>e.id===id));assert.ok(a?.kind==='circle'&&b?.kind==='circle');assert.equal(b.center.x-a.center.x,4);}
 } for(const reverse of [false,true]){
  const h=new History();const xs=reverse?[1e8+2,1e8+1]:[1e8+1,1e8+2];h.execute(xs.map((x,i)=>({type:'add' as const,entity:{id:`m${i}`,layerId:'0',kind:'circle' as const,center:p(x,0),radius:4}})));h.execute({type:'define-block',blockId:'def',name:'Far Pair',basePoint:p(0,0),sourceIds:['m0','m1']});
  const normal=new History(h.document);normal.execute({type:'add',entity:{id:'normal',layerId:'0',kind:'insert',handedness:1,blockId:'def',position:p(100,0),rotation:0,scale:1}});let n=0;normal.explodeEntities(['normal'],()=>`n${++n}`);const [a,b]=['n1','n2'].map(id=>normal.document.entities.find(e=>e.id===id));assert.ok(a?.kind==='circle'&&b?.kind==='circle');assert.equal(Math.abs(b.center.x-a.center.x),1);
  const before=h.document;assert.throws(()=>h.execute({type:'add',entity:{id:'bad',layerId:'0',kind:'insert',handedness:1,blockId:'def',position:p(1e16,0),rotation:0,scale:1}}),/precision|represent|distort/i);assert.equal(h.document,before);
 }
});
test('block names preserve exact native spelling and omit padded definitions/references explicitly in DXF',()=>{
 const h=new History();let n=0;function define(name:string){const i=++n;h.execute({type:'add',entity:{id:`l${i}`,layerId:'0',kind:'line',start:p(i,0),end:p(i+1,0)}});return h.execute({type:'define-block',blockId:`b${i}`,name,basePoint:p(0,0),sourceIds:[`l${i}`],instanceId:`i${i}`});}
 define('Door');define('West Door');assert.throws(()=>define('door'),/name|duplicate|exist/i);define(' Door ');define(' Spare ');const spare=h.document.blocks.find(b=>b.name===' Spare ');assert.ok(spare);h.execute({type:'add',entity:{id:'extra',layerId:'0',kind:'insert',handedness:1,blockId:spare.id,position:p(50,0),rotation:0,scale:1}});
 assert.deepEqual(h.document.blocks.map(b=>b.name),['Door','West Door',' Door ',' Spare ']);const roundNative=parseDocument(serializeDocument(h.document));assert.deepEqual(roundNative.blocks.map(b=>b.name),['Door','West Door',' Door ',' Spare ']);
 const result=writeDxf(h.document),round=readDxf(result.source);assert.deepEqual(round.document.blocks.map(b=>b.name),['Door','West Door']);assert.equal(round.document.entities.filter(e=>e.kind==='insert').length,2);
 for(const name of [' Door ',' Spare '])assert.ok(result.warnings.some(w=>w.includes(name)&&/omit/i.test(w)),`missing explicit omission for ${name}`);assert.ok(result.warnings.some(w=>w.includes(' Spare ')&&/2/.test(w)&&/insert|reference/i.test(w)),'expected count of two omitted dependent inserts');
});
