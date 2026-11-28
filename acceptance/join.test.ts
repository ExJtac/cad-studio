import {test} from 'node:test';import assert from 'node:assert/strict';import {writeFileSync} from 'node:fs';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';import {writeDxf} from '../src/dxf.ts';
const p=(x:number,y:number)=>({x,y}),v=(x:number,y:number,bulge=0)=>({point:p(x,y),bulge}),line=(id:string,x1:number,y1:number,x2:number,y2:number,layerId='0')=>({id,layerId,kind:'line' as const,start:p(x1,y1),end:p(x2,y2)}),arc=(id:string,startAngle:number,sweepAngle:number)=>({id,layerId:'0',kind:'arc' as const,center:p(0,0),radius:5,startAngle,sweepAngle});
test('line-source joins gapped collinear envelope with source direction/identity and skips offset line',()=>{
 const h=new History();h.execute([{type:'add',entity:line('source',2,0,0,0)},{type:'add',entity:line('other',5,0,7,0)},{type:'add',entity:line('offset',0,1e-12,7,1e-12)}]);const before=h.document;
 const r=h.joinEntities('source',['other','offset']);assert.equal(r.changed,true);assert.deepEqual(r.consumedIds,['other']);assert.ok(r.skipped.some(x=>x.id==='offset'&&x.reason));
 assert.deepEqual(h.document.entities.find(e=>e.id==='source'),line('source',7,0,0,0));assert.ok(h.document.entities.some(e=>e.id==='offset'));assert.ok(!h.document.entities.some(e=>e.id==='other'));
 const after=h.document;assert.deepEqual(parseDocument(serializeDocument(after)),after);h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
});
test('arc source anchored CCW fills gaps and explicit Close creates same-ID circle',()=>{
 const h=new History();h.execute([{type:'add',entity:arc('source',350,20)},{type:'add',entity:arc('other',30,30)}]);const r=h.joinEntities('source',['other']);assert.deepEqual(r.consumedIds,['other']);const a=h.document.entities[0];assert.equal(a.kind,'arc');if(a.kind==='arc'){assert.equal(a.startAngle,350);assert.equal(a.sweepAngle,70);}
 const closed=h.joinEntities('source',[],true);assert.equal(closed.changed,true);assert.deepEqual(h.document.entities[0],{id:'source',layerId:'0',kind:'circle',center:p(0,0),radius:5});
 const h2=new History();h2.execute([{type:'add',entity:arc('a',0,180)},{type:'add',entity:arc('b',180,180)}]);const full=h2.joinEntities('a',['b']);assert.equal(full.changed,false);assert.ok(full.skipped.some(x=>x.id==='b'&&/close/i.test(x.reason)));assert.equal(h2.document.entities.length,2);h2.joinEntities('a',[],true);assert.deepEqual(h2.document.entities.find(e=>e.id==='a'),{id:'a',layerId:'0',kind:'circle',center:p(0,0),radius:5});assert.ok(h2.document.entities.some(e=>e.id==='b'));
});
test('polyline source retains direction and source identity when reversed lines and arcs join',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'trade',name:'Trade',color:'#00ff00',visible:true,locked:false}});
 h.execute([{type:'add',entity:{id:'source',layerId:'trade',kind:'polyline',closed:false,vertices:[v(0,0),v(10,0,.75)]}},{type:'add',entity:line('reversed',20,0,10,0)},{type:'add',entity:{id:'arc',layerId:'0',kind:'arc',center:p(25,0),radius:5,startAngle:180,sweepAngle:180}}]);
 const r=h.joinEntities('source',['arc','reversed']);assert.deepEqual(new Set(r.consumedIds),new Set(['arc','reversed']));assert.ok(r.lostDormantBulges.some(x=>x.id==='source'&&x.bulge===.75));
 const result=h.document.entities.find(e=>e.id==='source');assert.equal(result?.kind,'polyline');if(result?.kind==='polyline'){assert.equal(result.layerId,'trade');assert.equal(result.closed,false);assert.deepEqual(result.vertices,[v(0,0),v(10,0),v(20,0,1),v(30,0)]);}
 writeFileSync('verification/join-control.dxf',writeDxf(h.document).source);
});
test('authored near-gap remains disconnected, branch and locked consumption fail atomically',()=>{
 const source={id:'source',layerId:'0',kind:'polyline' as const,closed:false,vertices:[v(0,0),v(10,0)]};
 const h=new History();h.execute([{type:'add',entity:source},{type:'add',entity:line('gap',10+1e-12,0,20,0)}]);const original=h.document;const skipped=h.joinEntities('source',['gap']);assert.equal(skipped.changed,false);assert.ok(skipped.skipped.some(x=>x.id==='gap'&&x.reason));assert.equal(h.document,original);
 const branch=new History();branch.execute([{type:'add',entity:source},{type:'add',entity:line('a',10,0,20,0)},{type:'add',entity:line('b',10,0,10,10)}]);branch.execute({type:'rename',name:'Changed'});branch.undo();const before=branch.document,revision=branch.revision;assert.throws(()=>branch.joinEntities('source',['a','b']),/branch|ambigu/i);assert.equal(branch.document,before);assert.equal(branch.revision,revision);assert.equal(branch.canRedo,true);
 const locked=new History();locked.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:false}});locked.execute([{type:'add',entity:source},{type:'add',entity:line('candidate',10,0,20,0,'locked')}]);locked.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:true}});const old=locked.document;assert.throws(()=>locked.joinEntities('source',['candidate']));assert.equal(locked.document,old);
});
test('M12-derived clockwise arc reconnects at translated coordinates without changing represented shape',()=>{
 const B=1e9,h=new History();h.execute({type:'add',entity:{id:'curved',layerId:'0',kind:'polyline',closed:false,vertices:[v(B,B),v(B+10,B,-1),v(B+20,B)]}});let n=0;const e=h.explodePolylines(['curved'],()=>`part-${++n}`);
 h.execute({type:'add',entity:{id:'seed',layerId:'0',kind:'polyline',closed:false,vertices:[v(B-10,B),v(B,B)]}});const report=h.joinEntities('seed',e.pieceIds);assert.deepEqual(new Set(report.consumedIds),new Set(e.pieceIds));
 const out=h.document.entities.find(e=>e.id==='seed');assert.ok(out?.kind==='polyline');assert.deepEqual(out.vertices,[v(B-10,B),v(B,B),v(B+10,B,-1),v(B+20,B)]);
});
test('unique connected line cycle becomes closed source polyline with preserved direction',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'seed',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0),v(10,0)]}},{type:'add',entity:line('a',10,0,10,10)},{type:'add',entity:line('b',0,10,10,10)},{type:'add',entity:line('c',0,10,0,0)}]);
 const result=h.joinEntities('seed',['b','c','a']);assert.equal(result.changed,true);assert.equal(result.consumedIds.length,3);const s=h.document.entities.find(e=>e.id==='seed');assert.ok(s?.kind==='polyline');assert.equal(s.closed,true);assert.deepEqual(s.vertices,[v(0,0),v(10,0),v(10,10),v(0,10)]);
});
test('anchor-straddling source arc candidate is explicitly skipped; failed join keeps redo',()=>{
 const h=new History();h.execute([{type:'add',entity:arc('source',0,45)},{type:'add',entity:arc('straddle',350,20)}]);h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
 const r=h.joinEntities('source',['straddle']);assert.equal(r.changed,false);assert.ok(r.skipped.some(x=>x.id==='straddle'&&/close|anchor|full/i.test(x.reason)));assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
});
test('prepend preserves source terminal dormant bulge without activating it',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'seed',layerId:'0',kind:'polyline',closed:false,vertices:[v(10,0),v(20,0,.75)]}},{type:'add',entity:line('prepend',0,0,10,0)}]);
 const result=h.joinEntities('seed',['prepend']);assert.equal(result.changed,true);assert.deepEqual(result.lostDormantBulges,[]);const s=h.document.entities.find(e=>e.id==='seed');assert.ok(s?.kind==='polyline');assert.equal(s.closed,false);assert.deepEqual(s.vertices,[v(0,0),v(10,0),v(20,0,.75)]);
});
test('visibly distinct derived arc endpoint is not snapped into polyline chain',()=>{
 const B=1e9,h=new History();h.execute([{type:'add',entity:{id:'seed',layerId:'0',kind:'polyline',closed:false,vertices:[v(B,B),v(B+10,B)]}},{type:'add',entity:{id:'arc',layerId:'0',kind:'arc',center:p(B+15.001,B),radius:5,startAngle:180,sweepAngle:180}}]);
 const before=h.document,r=h.joinEntities('seed',['arc']);assert.equal(r.changed,false);assert.ok(r.skipped.some(x=>x.id==='arc'&&x.reason));assert.equal(h.document,before);
});
