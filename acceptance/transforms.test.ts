import {test} from 'node:test';
import assert from 'node:assert/strict';
import {History,serializeDocument} from '../src/cad.ts';
const line={id:'l',layerId:'0',kind:'line' as const,start:{x:1,y:2},end:{x:4,y:2}};
const arc={id:'a',layerId:'0',kind:'arc' as const,center:{x:2,y:3},radius:5,startAngle:350,sweepAngle:40};
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
test('copy, CCW rotate, uniform scale preserve identities and undo atomically',()=>{
 const h=new History(); h.execute([{type:'add',entity:line},{type:'add',entity:arc}]);
 h.execute({type:'copy',copies:[{id:'l',newId:'copy'}],delta:{x:10,y:-3}});
 assert.deepEqual(h.document.entities[2],{...line,id:'copy',start:{x:11,y:-1},end:{x:14,y:-1}});
 h.execute({type:'rotate',ids:['l','a'],base:{x:0,y:0},angle:90});
 const l=h.document.entities[0],a=h.document.entities[1];
 assert.equal(l.kind,'line'); if(l.kind==='line'){near(l.start.x,-2);near(l.start.y,1);near(l.end.x,-2);near(l.end.y,4);}
 assert.equal(a.kind,'arc'); if(a.kind==='arc'){near(a.center.x,-3);near(a.center.y,2);near(a.startAngle,80);near(a.sweepAngle,40);near(a.radius,5);}
 h.execute({type:'scale',ids:['l','a'],base:{x:0,y:0},factor:2});
 const scaled=h.document.entities[1]; if(scaled.kind==='arc'){near(scaled.center.x,-6);near(scaled.center.y,4);near(scaled.radius,10);}
 assert.equal(h.undo(),true);assert.deepEqual(h.document.entities[1],a);
 assert.equal(h.undo(),true);assert.deepEqual(h.document.entities[0],line);assert.deepEqual(h.document.entities[1],arc);
 assert.equal(h.redo(),true);assert.deepEqual(h.document.entities[1],a);
});
test('invalid mixed transforms do not mutate or consume history',()=>{
 const h=new History();h.execute({type:'add',entity:line}); const before=serializeDocument(h.document);
 assert.throws(()=>h.execute({type:'rotate',ids:['l','missing'],base:{x:0,y:0},angle:90}));
 assert.throws(()=>h.execute({type:'scale',ids:['l'],base:{x:0,y:0},factor:0}));
 assert.throws(()=>h.execute({type:'copy',copies:[{id:'l',newId:'l'}],delta:{x:1,y:1}}));
 assert.equal(serializeDocument(h.document),before); assert.equal(h.undo(),true);assert.equal(h.document.entities.length,0);
});
test('locked layers and no-op transforms preserve content and history',()=>{
 const h=new History();h.execute({type:'add',entity:line});
 assert.equal(h.execute({type:'rotate',ids:['l'],base:{x:0,y:0},angle:360}),false);
 assert.equal(h.execute({type:'scale',ids:['l'],base:{x:0,y:0},factor:1}),false);
 h.execute({type:'put-layer',layer:{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:true}});
 const before=serializeDocument(h.document);
 for(const command of [
  {type:'copy' as const,copies:[{id:'l',newId:'c'}],delta:{x:1,y:1}},
  {type:'rotate' as const,ids:['l'],base:{x:0,y:0},angle:90},
  {type:'scale' as const,ids:['l'],base:{x:0,y:0},factor:2}
 ]) assert.throws(()=>h.execute(command),/visible and unlocked/);
 assert.equal(serializeDocument(h.document),before);h.undo();assert.equal(h.document.layers[0].locked,false);
});
