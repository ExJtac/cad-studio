import {test} from 'node:test';import assert from 'node:assert/strict';import {writeFileSync} from 'node:fs';import {History,parseDocument,serializeDocument} from '../src/cad.ts';import {writeDxf} from '../src/dxf.ts';
const p=(x:number,y:number)=>({x,y}),v=(x:number,y:number,bulge=0)=>({point:p(x,y),bulge}),line=(id:string,x1:number,y1:number,x2:number,y2:number,layerId='0')=>({id,layerId,kind:'line' as const,start:p(x1,y1),end:p(x2,y2)}),arc=(id:string,startAngle:number,sweepAngle:number)=>({id,layerId:'0',kind:'arc' as const,center:p(0,0),radius:5,startAngle,sweepAngle});
test('two separate rectangle cycles remain two closed polylines, not collinear bridged',()=>{
 const h=new History();h.execute([{type:'add',entity:line('a1',0,0,10,0)},{type:'add',entity:line('a2',10,0,10,10)},{type:'add',entity:line('a3',10,10,0,10)},{type:'add',entity:line('a4',0,10,0,0)},{type:'add',entity:line('b1',20,0,30,0)},{type:'add',entity:line('b2',30,0,30,10)},{type:'add',entity:line('b3',30,10,20,10)},{type:'add',entity:line('b4',20,10,20,0)}]);const before=h.document;
 const r=h.joinMultiple(['a1','a2','a3','a4','b1','b2','b3','b4']);assert.equal(r.changed,true);assert.equal(r.groups.length,2);assert.deepEqual(r.groups.map(g=>g.outputId),['a1','b1']);
 const [a,b]=h.document.entities;assert.ok(a.kind==='polyline'&&b.kind==='polyline');if(a.kind==='polyline'&&b.kind==='polyline'){assert.equal(a.closed,true);assert.equal(b.closed,true);assert.deepEqual(a.vertices,[v(0,0),v(10,0),v(10,10),v(0,10)]);assert.deepEqual(b.vertices,[v(20,0),v(30,0),v(30,10),v(20,10)]);}
 const after=h.document;h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
});
test('separated collinear lines merge into first source direction and layer',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'trade',name:'Trade',color:'#00ff00',visible:true,locked:false}});h.execute([{type:'add',entity:line('first',2,0,0,0,'trade')},{type:'add',entity:line('other',5,0,7,0)}]);
 const r=h.joinMultiple(['other','first']);assert.equal(r.changed,true);assert.equal(r.groups[0].outputId,'first');assert.deepEqual(h.document.entities,[line('first',7,0,0,0,'trade')]);
});
test('same-circle full coverage becomes circle and separated arcs use minimum envelope',()=>{
 const h=new History();h.execute([{type:'add',entity:arc('a',0,180)},{type:'add',entity:arc('b',180,180)}]);h.joinMultiple(['a','b']);assert.deepEqual(h.document.entities,[{id:'a',layerId:'0',kind:'circle',center:p(0,0),radius:5}]);
 const h2=new History();h2.execute([{type:'add',entity:arc('a',350,20)},{type:'add',entity:arc('b',30,30)}]);h2.joinMultiple(['a','b']);const result=h2.document.entities[0];assert.equal(result.kind,'arc');if(result.kind==='arc'){assert.equal(result.startAngle,350);assert.equal(result.sweepAngle,70);}
});
test('actual Explode mixed line/clockwise arc rejoins into source-directed polyline',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'original',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0),v(10,0,-1),v(20,0,.75)]}});let n=0;const e=h.explodePolylines(['original'],()=>`part-${++n}`);const result=h.joinMultiple(e.pieceIds);
 assert.equal(result.groups.length,1);assert.equal(result.groups[0].outputId,'part-1');const joined=h.document.entities[0];assert.ok(joined.kind==='polyline');assert.deepEqual(joined.vertices,[v(0,0),v(10,0,-1),v(20,0)]);assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);writeFileSync('verification/join-multiple-control.dxf',writeDxf(h.document).source);
});
test('branch is retained/reported while independent valid group commits in one undo',()=>{
 const h=new History();h.execute([{type:'add',entity:line('fork1',0,0,10,0)},{type:'add',entity:line('fork2',10,0,20,0)},{type:'add',entity:line('fork3',10,0,10,10)},{type:'add',entity:line('good1',0,20,2,20)},{type:'add',entity:line('good2',5,20,7,20)}]);const before=h.document;
 const r=h.joinMultiple(['fork1','fork2','fork3','good1','good2']);assert.equal(r.changed,true);assert.ok(r.skipped.filter(x=>x.id.startsWith('fork')).length===3);assert.ok(['fork1','fork2','fork3'].every(id=>h.document.entities.some(e=>e.id===id)));assert.deepEqual(h.document.entities.find(e=>e.id==='good1'),line('good1',0,20,7,20));
 h.undo();assert.deepEqual(h.document,before);
});
test('locked participating group aborts all eligible groups and preserves redo',()=>{
 const h=new History();h.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:false}});h.execute([{type:'add',entity:line('a',0,0,2,0)},{type:'add',entity:line('b',5,0,7,0,'locked')},{type:'add',entity:line('c',0,20,2,20)},{type:'add',entity:line('d',5,20,7,20)}]);h.execute({type:'put-layer',layer:{id:'locked',name:'Locked',color:'#ffffff',visible:true,locked:true}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
 assert.throws(()=>h.joinMultiple(['a','b','c','d']));assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
});
test('polyline component remains polyline and explicit source semantics remain distinct',()=>{
 const h=new History();h.execute([{type:'add',entity:{id:'poly',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0),v(2,0)]}},{type:'add',entity:line('next',2,0,5,0)}]);h.joinMultiple(['poly','next']);const out=h.document.entities[0];assert.equal(out.id,'poly');assert.equal(out.kind,'polyline');if(out.kind==='polyline')assert.deepEqual(out.vertices,[v(0,0),v(2,0),v(5,0)]);
 const other=new History();other.execute([{type:'add',entity:line('first',0,0,2,0)},{type:'add',entity:line('second',5,0,7,0)}]);other.joinEntities('first',['second']);assert.equal(other.document.entities[0].kind,'line');
});
test('equal arc gaps use smallest normalized output start deterministically',()=>{
 const h=new History();h.execute([{type:'add',entity:arc('first',0,90)},{type:'add',entity:arc('second',180,90)}]);h.joinMultiple(['second','first']);const result=h.document.entities[0];assert.equal(result.id,'first');assert.equal(result.kind,'arc');if(result.kind==='arc'){assert.equal(result.startAngle,0);assert.equal(result.sweepAngle,270);}
});
test('a representable residual angular gap never becomes a fabricated circle',()=>{
 const h=new History();h.execute([{type:'add',entity:arc('a',0,180)},{type:'add',entity:arc('b',180,179.99999999999994)}]);const before=h.document;
 try{const report=h.joinMultiple(['a','b']);if(report.changed){const result=h.document.entities[0];assert.equal(result.kind,'arc');if(result.kind==='arc')assert.ok(result.sweepAngle<360);}else assert.ok(report.skipped.length>0);}
 catch(e){if(e instanceof assert.AssertionError)throw e;assert.match(String(e),/precision|represent|gap/i);assert.equal(h.document,before);}
});
