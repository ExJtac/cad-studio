import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync,writeFileSync} from 'node:fs';
import {History,parseDocument,serializeDocument,bounds,snapCandidates} from '../src/cad.ts';import {ellipsePointAt,ellipseMidpoint} from '../src/ellipse.ts';import {selectInRegion} from '../src/selection.ts';import {readDxf,writeDxf} from '../src/dxf.ts';import {trimGeometry} from '../src/edge-edits.ts';import {offsetGeometry} from '../src/offset.ts';
const p=(x:number,y:number)=>({x,y}),near=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`),tau=2*Math.PI;
const ellipse={kind:'ellipse' as const,center:p(2,3),majorAxis:p(6,8),ratio:.5,startParameter:0,sweepParameter:tau};
test('v5 producer fixture migrates to v6 retaining shared blocks and all source facts',()=>{
 const source=JSON.parse(readFileSync('acceptance/fixtures/m17-produced-v5.cadstudio','utf8'));const d=parseDocument(JSON.stringify(source));assert.equal(d.version,19);assert.deepEqual(d.blocks,source.blocks.map((b:any)=>({...b,entities:b.entities.map((e:any)=>e.kind==='text'||e.kind==='insert'?{...e,handedness:1}:e)})));assert.deepEqual(d.entities,source.entities.map((e:any)=>e.kind==='text'||e.kind==='insert'?{...e,handedness:1}:e));assert.deepEqual(d.layers,source.layers);assert.equal(d.units,source.units);
});
test('rotated ellipse full and quarter bounds use analytic extrema',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'e',layerId:'0',...ellipse}});const b=bounds(h.document.entities)!;near(b.minX,2-Math.sqrt(52));near(b.maxX,2+Math.sqrt(52));near(b.minY,3-Math.sqrt(73));near(b.maxY,3+Math.sqrt(73));
 assert.deepEqual(selectInRegion(h.document,p(1.9,2.9),p(2.1,3.1),'crossing'),[]);
 const q=new History();q.execute({type:'add',entity:{id:'q',layerId:'0',...ellipse,sweepParameter:Math.PI/2}});const box=bounds(q.document.entities)!;near(box.minX,-2);near(box.maxX,8);near(box.minY,6);near(box.maxY,3+Math.sqrt(73));
 const start=ellipsePointAt({...ellipse,sweepParameter:Math.PI/2},0),end=ellipsePointAt({...ellipse,sweepParameter:Math.PI/2},1);near(start.x,8);near(start.y,11);near(end.x,-2);near(end.y,6);
});
test('partial midpoint uses true half arc length, not parameter half',()=>{
 const q={kind:'ellipse' as const,center:p(0,0),majorAxis:p(10,0),ratio:.5,startParameter:0,sweepParameter:Math.PI/2};const m=ellipseMidpoint(q);
 // Independently integrated by acceptance/ellipse-oracle.py (Simpson+bisection).
 near(m.x,5.9447189148406,1e-7);near(m.y,4.0205819548771915,1e-7);assert.ok(Math.abs(m.x-10/Math.SQRT2)>.5);
 const h=new History();h.execute({type:'add',entity:{id:'q',layerId:'0',...q}});const snap=snapCandidates(h.document.entities[0]).find(x=>x.mode==='midpoint');assert.ok(snap);near(snap.point.x,m.x,1e-8);near(snap.point.y,m.y,1e-8);
});
test('extreme aspect near origin and translated moderate ellipse retain analytic bounds',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'e',layerId:'0',kind:'ellipse',center:p(0,0),majorAxis:p(10,0),ratio:1e-6,startParameter:0,sweepParameter:tau}});const b=bounds(h.document.entities)!;near(b.minX,-10);near(b.maxX,10);near(b.minY,-1e-5,1e-12);near(b.maxY,1e-5,1e-12);
 const t=new History();t.execute({type:'add',entity:{id:'t',layerId:'0',kind:'ellipse',center:p(1e6,-1e6),majorAxis:p(10,0),ratio:.5,startParameter:0,sweepParameter:tau}});const tb=bounds(t.document.entities)!;near(tb.minX,1e6-10);near(tb.maxX,1e6+10);near(tb.minY,-1e6-5);near(tb.maxY,-1e6+5);
});
test('invalid ellipses and missing Trim contacts refuse without mutation',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'e',layerId:'0',...ellipse}});const before=h.document,revision=h.revision;
 for(const bad of [{...ellipse,majorAxis:p(0,0)},{...ellipse,ratio:0},{...ellipse,ratio:1.1},{...ellipse,sweepParameter:0},{...ellipse,startParameter:.5,sweepParameter:tau}])assert.throws(()=>h.execute({type:'add',entity:{id:'bad',layerId:'0',...bad}}));
 assert.throws(()=>trimGeometry(ellipse,[{kind:'line',start:p(100,100),end:p(101,101)}],p(8,11)));assert.throws(()=>offsetGeometry(ellipse,1,p(0,0)));assert.equal(h.document,before);assert.equal(h.revision,revision);
});
test('DXF ezdxf-generated ELLIPSE preserves relative axis and wrapped parameters',()=>{
 const r=readDxf(readFileSync('acceptance/fixtures/ezdxf-ellipse.dxf','utf8'));const es=r.document.entities;assert.equal(es.length,2);assert.ok(es.every(e=>e.kind==='ellipse'));
 const e=es[0];if(e.kind==='ellipse'){assert.deepEqual(e.center,p(2,3));assert.deepEqual(e.majorAxis,p(6,8));near(e.ratio,.5);near(e.startParameter,5.5);near(e.sweepParameter,tau-5.5+.8);}
 const full=es[1];if(full.kind==='ellipse'){near(full.startParameter,0);near(full.sweepParameter,tau);near(full.ratio,.1);}writeFileSync('verification/ellipse-control.dxf',writeDxf(r.document).source);
});
test('similarity, mirror and block instance preserve ellipse facts',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'e',layerId:'0',...ellipse,sweepParameter:Math.PI/2}});h.execute({type:'mirror',copies:[{id:'e',newId:'m'}],axisStart:p(0,-1),axisEnd:p(0,1)});const m=h.document.entities.find(e=>e.id==='m');assert.equal(m?.kind,'ellipse');if(m?.kind==='ellipse'){near(m.center.x,-2);near(m.center.y,3);near(m.majorAxis.x,-6);near(m.majorAxis.y,8);near(m.startParameter,3*Math.PI/2);near(m.sweepParameter,Math.PI/2);}
 h.execute({type:'define-block',blockId:'b',name:'E',basePoint:p(2,3),sourceIds:['e']});h.execute({type:'add',entity:{id:'i',layerId:'0',kind:'insert',handedness:1,blockId:'b',position:p(100,200),rotation:90,scale:2}});let n=0;h.explodeEntities(['i'],()=>`piece${++n}`);const e=h.document.entities.find(e=>e.id==='piece1');assert.equal(e?.kind,'ellipse');if(e?.kind==='ellipse'){near(e.center.x,100);near(e.center.y,200);near(e.majorAxis.x,-16);near(e.majorAxis.y,12);near(e.ratio,.5);}
});
test('translated extreme aspect precision refusal preserves document and redo',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'line',layerId:'0',kind:'line',start:p(0,0),end:p(1,1)}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
 assert.throws(()=>h.execute({type:'add',entity:{id:'e',layerId:'0',kind:'ellipse',center:p(1e6,-1e6),majorAxis:p(10,0),ratio:1e-6,startParameter:0,sweepParameter:tau}}),/represent|precision/i);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
});
test('missing Trim contacts, Offset and unsupported Join refuse atomically; Explode reports unsupported',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'e',layerId:'0',...ellipse}},{type:'add',entity:{id:'line',layerId:'0',kind:'line',start:p(100,100),end:p(101,101)}}]);h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
 assert.throws(()=>h.execute({type:'trim',targetId:'e',boundaryIds:['line'],pick:p(8,11),splitId:'new'}),/intersect|contact|cut/i);
 assert.throws(()=>h.execute({type:'offset',targetId:'e',newIds:['new'],distance:1,side:p(0,0)}));
 assert.throws(()=>h.joinEntities('e',['line']));
 const r=h.explodeEntities(['e'],()=> 'new');assert.equal(r.changed,false);assert.ok(r.skipped.some(x=>x.id==='e'&&x.kind==='ellipse'));
 assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
});
test('wrapped asymmetric and extreme-aspect half-length midpoint match independent converged quadrature',()=>{
 // Composite Simpson with 4096 and 8192 panels converged in acceptance/ellipse-oracle.py.
 const wrapped={...ellipse,startParameter:5.5,sweepParameter:tau-5.5+.8},m=ellipseMidpoint(wrapped);near(m.x,7.946102621663785,1e-7);near(m.y,11.039310619204654,1e-7);
 const extreme={kind:'ellipse' as const,center:p(0,0),majorAxis:p(10,0),ratio:1e-6,startParameter:0,sweepParameter:Math.PI/2},e=ellipseMidpoint(extreme);near(e.x,5.000000000130984,1e-7);near(e.y,8.660254037768764e-6,1e-12);
});
test('DXF block member ellipse projects analytically and remains a shared BLOCK/INSERT',()=>{
 const r=readDxf(readFileSync('acceptance/fixtures/ezdxf-ellipse-block.dxf','utf8'));assert.equal(r.document.blocks.length,1);assert.equal(r.document.blocks[0].entities[0].kind,'ellipse');const insert=r.document.entities.find(e=>e.kind==='insert');assert.ok(insert?.kind==='insert');
 writeFileSync('verification/ellipse-block-control.dxf',writeDxf(r.document).source);const h=new History(r.document);let n=0;const result=h.explodeEntities([insert.id],()=>`p${++n}`);assert.equal(result.pieceIds.length,1);const e=h.document.entities.find(e=>e.id==='p1');assert.equal(e?.kind,'ellipse');if(e?.kind==='ellipse'){near(e.center.x,96);near(e.center.y,204);near(e.majorAxis.x,0);near(e.majorAxis.y,8);near(e.ratio,.5);near(e.sweepParameter,Math.PI/2);}
});
test('short translated partial arc either preserves analytic chord or rejects atomically',()=>{
 const shape={kind:'ellipse' as const,center:p(0,0),majorAxis:p(10,0),ratio:.5,startParameter:1,sweepParameter:1e-6};
 const dx=-20*Math.sin(1+5e-7)*Math.sin(5e-7),dy=10*Math.cos(1+5e-7)*Math.sin(5e-7),expected=Math.hypot(dx,dy);
 const start=ellipsePointAt(shape,0),end=ellipsePointAt(shape,1);near(Math.hypot(end.x-start.x,end.y-start.y),expected,expected*1e-6);
 const h=new History(),before=h.document,revision=h.revision;const translated={...shape,center:p(1e9,1e9)};
 try{h.execute({type:'add',entity:{id:'e',layerId:'0',...translated}});const a=ellipsePointAt(translated,0),b=ellipsePointAt(translated,1);near(Math.hypot(b.x-a.x,b.y-a.y),expected,expected*1e-6);}
 catch(e){if(e instanceof assert.AssertionError)throw e;assert.match(String(e),/chord|precision|represent/i);assert.match(String(e),/nearer the origin|wider/i);assert.equal(h.document,before);assert.equal(h.revision,revision);}
});
