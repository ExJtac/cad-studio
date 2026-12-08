import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync,writeFileSync} from 'node:fs';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';import {projectedEntities,occurrenceIds} from '../src/blocks.ts';import {selectInRegion} from '../src/selection.ts';import {readDxf,writeDxf} from '../src/dxf.ts';
const p=(x:number,y:number)=>({x,y});const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
function fixture(){return readDxf(readFileSync('acceptance/fixtures/ezdxf-nested-forward.dxf','utf8')).document;}
test('forward DXF nesting composes transforms, layers, paths and one-level explode',()=>{
 const d=fixture();assert.equal(d.blocks.length,2);const top=d.entities.find(e=>e.kind==='insert');assert.ok(top);const group=projectedEntities(d).find(g=>g.owner.id===top.id)!;assert.equal(group.members.length,2);
 const l=group.members.find(m=>m.entity.kind==='line')!,c=group.members.find(m=>m.entity.kind==='circle')!;assert.ok(l&&c&&l.entity.kind==='line'&&c.entity.kind==='circle');
 if(l.entity.kind==='line'&&c.entity.kind==='circle'){near(l.entity.start.x,88);near(l.entity.start.y,209);near(l.entity.end.x,76);near(l.entity.end.y,209);near(c.entity.center.x,88);near(c.entity.center.y,203);near(c.entity.radius,3);assert.equal(d.layers.find(x=>x.id===l.entity.layerId)?.name,'Furniture');assert.equal(d.layers.find(x=>x.id===c.entity.layerId)?.name,'Fixtures');}
 assert.equal(occurrenceIds(l.path).length,2);assert.equal(occurrenceIds(c.path).length,2);assert.deepEqual(selectInRegion(d,p(80,208.9),p(81,209.1),'crossing'),[top.id]);
 const h=new History(d);let n=0;const r=h.explodeEntities([top.id],()=>`new-${++n}`);assert.equal(r.pieceIds.length,1);const inner=h.document.entities.find(e=>e.id===r.pieceIds[0]);assert.ok(inner?.kind==='insert');if(inner?.kind==='insert'){near(inner.position.x,88);near(inner.position.y,209);near(inner.rotation,180);near(inner.scale,6);}
 const r2=h.explodeEntities(r.pieceIds,()=>`new-${++n}`);assert.equal(r2.pieceIds.length,2);h.undo();assert.equal(h.document.entities.find(e=>e.id===r.pieceIds[0])?.kind,'insert');h.undo();assert.deepEqual(h.document,d);h.redo();h.redo();assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
 writeFileSync('verification/nested-block-control.dxf',writeDxf(d).source);
});
test('unsupported nested leaf propagates to dependent definitions and retains independent content',()=>{
 const source=readFileSync('acceptance/fixtures/ezdxf-nested-unsupported.dxf','utf8');const supported=readDxf(source);assert.ok(supported.document.blocks.find(b=>b.name==='UnsupportedLeaf')?.entities.some(e=>e.kind==='spline'));assert.ok(supported.document.blocks.some(b=>b.name==='Dependent'));assert.equal(supported.document.entities.filter(e=>e.kind==='insert').length,3);
 const r=readDxf(source.replace(/(\r?\n)SPLINE(\r?\n)/,'$1HELIX$2'));assert.ok(r.document.blocks.some(b=>b.name==='Independent'));assert.ok(!r.document.blocks.some(b=>b.name==='UnsupportedLeaf'||b.name==='Dependent'));assert.equal(r.document.entities.filter(e=>e.kind==='insert').length,1);assert.match(r.warnings.join(' '),/UnsupportedLeaf/i);assert.match(r.warnings.join(' '),/Dependent/i);assert.match(r.warnings.join(' '),/2/);
});
test('genuine v6 drawing migrates with facts preserved',()=>{
 const old=JSON.parse(readFileSync('acceptance/fixtures/m18-produced-v6.cadstudio','utf8'));const now=parseDocument(JSON.stringify(old));assert.equal(now.version,20);assert.deepEqual(now.blocks,old.blocks.map((b:any)=>({...b,entities:b.entities.map((e:any)=>e.kind==='text'||e.kind==='insert'?{...e,handedness:1}:e)})));assert.deepEqual(now.entities,old.entities.map((e:any)=>e.kind==='text'||e.kind==='insert'?{...e,handedness:1}:e));assert.deepEqual(now.layers,old.layers);assert.equal(now.units,old.units);
});
test('ancestor visibility gates descendant geometry and transitive redefine respects locked top-level owners',()=>{
 const h=new History(fixture());const top=h.document.entities.find(e=>e.kind==='insert')!;const furniture=h.document.layers.find(l=>l.name==='Furniture')!;const fixtures=h.document.layers.find(l=>l.name==='Fixtures')!;
 h.execute({type:'put-layer',layer:{...fixtures,visible:false}});const g=projectedEntities(h.document).find(x=>x.owner.id===top.id)!;assert.equal(g.members.filter(m=>m.visible).length,1);assert.deepEqual(selectInRegion(h.document,p(87.9,202.9),p(88.1,203.1),'crossing'),[]);
 h.execute({type:'put-layer',layer:{...fixtures,visible:true}});h.execute({type:'add',entity:{id:'replacement',layerId:'0',kind:'line',start:p(10,20),end:p(13,20)}});const inner=h.document.blocks.find(b=>b.name==='InnerA')!;h.execute({type:'put-layer',layer:{...furniture,locked:true}});const before=h.document;assert.throws(()=>h.execute({type:'redefine-block',blockId:inner.id,basePoint:p(10,20),sourceIds:['replacement']}),/lock|layer/i);assert.equal(h.document,before);
 h.execute({type:'put-layer',layer:{...furniture,locked:false}});h.execute({type:'redefine-block',blockId:inner.id,basePoint:p(10,20),sourceIds:['replacement']});const leaf=projectedEntities(h.document).find(x=>x.owner.id===top.id)!.members[0].entity;assert.equal(leaf.kind,'line');if(leaf.kind==='line'){near(leaf.end.x,70);near(leaf.end.y,209);}
});
test('unrepresentable intermediate insertion is excluded while faithful leaf remains and explode refuses',()=>{
 const source=JSON.parse(serializeDocument(fixture()));const a=source.blocks.find((b:any)=>b.name==='InnerA'),b=source.blocks.find((b:any)=>b.name==='OuterB');a.basePoint=p(0,0);a.entities=[{kind:'line',id:'l',layerId:'0',start:p(-1,0),end:p(3,0)}];b.basePoint=p(0,0);b.entities[0].position=p(1,0);b.entities[0].rotation=0;b.entities[0].scale=1;source.entities[0].rotation=0;source.entities[0].scale=1;
 for(const x of [100,1e16]){source.entities[0].position=p(x,0);const h=new History(parseDocument(JSON.stringify(source)));const top=h.document.entities[0];const g=projectedEntities(h.document)[0];assert.equal(g.members[0].entity.kind,'line');const nested=g.insertions.find(i=>i.path);assert.ok(nested);assert.equal(nested.representable,x===100);if(x===100)near(nested.point.x,101);let n=0;if(x===100){assert.equal(h.explodeEntities([top.id],()=>`x${++n}`).pieceIds.length,1);}else{const before=h.document;assert.throws(()=>h.explodeEntities([top.id],()=>`x${++n}`),/precision|represent|distort|changing its geometry/i);assert.equal(h.document,before);}}
});
test('nested sibling frames reject distorted separation at distant placement, independently of order',()=>{
 const base=JSON.parse(serializeDocument(fixture()));const original=base.entities[0];
 for(const reverse of [false,true])for(const offset of [100,1e16])for(const spacing of [1,4]){
  const centers=reverse?[1e8+1+spacing,1e8+1]:[1e8+1,1e8+1+spacing];
  base.version=8;base.mirrorText=false;delete base.solids;base.blocks=centers.map((x:number,i:number)=>({id:`d${i}`,name:`D${i}`,basePoint:p(0,0),entities:[{id:'c',kind:'circle',layerId:'0',center:p(x,0),radius:4}]}));
  base.blocks.push({id:'parent',name:'Parent',basePoint:p(0,0),entities:centers.map((_:number,i:number)=>({id:`r${i}`,kind:'insert',handedness:1,layerId:'0',blockId:`d${i}`,position:p(offset,0),rotation:0,scale:1}))});
  base.entities=[{...original,blockId:'parent',position:p(0,0),rotation:0,scale:1}];
  if(offset===1e16&&spacing===1){assert.throws(()=>parseDocument(JSON.stringify(base)),/precision|represent|distort|geometry/i);}
  else {const d=parseDocument(JSON.stringify(base));const circles=projectedEntities(d)[0].members.map(m=>m.entity);assert.ok(circles[0].kind==='circle'&&circles[1].kind==='circle');if(circles[0].kind==='circle'&&circles[1].kind==='circle')assert.equal(Math.abs(circles[0].center.x-circles[1].center.x),spacing);}
 }
});
test('noncardinal fractional nested transforms agree with independent ezdxf world coordinates',()=>{
 const d=readDxf(readFileSync('acceptance/fixtures/ezdxf-nested-inclined.dxf','utf8')).document;const e=projectedEntities(d)[0].members[0].entity;assert.equal(e.kind,'line');if(e.kind==='line'){near(e.start.x,100.36738690619158);near(e.start.y,206.23919280525604);near(e.end.x,100.56205257681988);near(e.end.y,210.92264895714632);}
});
