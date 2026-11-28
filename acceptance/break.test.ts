import {test} from 'node:test';import assert from 'node:assert/strict';import {writeFileSync} from 'node:fs';
import {History,parseDocument,serializeDocument} from '../src/cad.ts';import {writeDxf} from '../src/dxf.ts';
const p=(x:number,y:number)=>({x,y}),v=(x:number,y:number,bulge=0)=>({point:p(x,y),bulge}),near=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
const line={id:'source',layerId:'0',kind:'line' as const,start:p(0,0),end:p(10,0)};
test('off-curve line picks project to 3 and 7, retain two ordered IDs atomically',()=>{
 const h=new History();h.execute({type:'add',entity:line});const before=h.document;h.breakEntity('source',p(3,2),p(7,-2),()=> 'second');
 assert.deepEqual(h.document.entities,[{...line,end:p(3,0)},{...line,id:'second',start:p(7,0)}]);const after=h.document;assert.deepEqual(parseDocument(serializeDocument(after)),after);h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,after);
});
test('single/equal interior split; endpoint no-op preserves redo; entire gap deletes source',()=>{
 const h=new History();h.execute({type:'add',entity:line});h.breakEntity('source',p(5,3),undefined,()=> 'second');assert.deepEqual(h.document.entities,[{...line,end:p(5,0)},{...line,id:'second',start:p(5,0)}]);h.undo();
 const h2=new History();h2.execute({type:'add',entity:line});h2.breakEntity('source',p(5,2),p(5,-2),()=> 'second');assert.equal(h2.document.entities.length,2);h2.undo();const before=h2.document,revision=h2.revision;
 h2.breakEntity('source',p(-1,0),undefined,()=> 'unused');assert.equal(h2.document,before);assert.equal(h2.revision,revision);assert.equal(h2.canRedo,true);
 h2.breakEntity('source',p(-1,0),p(11,0),()=> 'unused');assert.equal(h2.document.entities.length,0);h2.undo();assert.deepEqual(h2.document,before);
});
test('arc across zero and ordered circle cuts preserve analytic angles',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'arc',layerId:'0',kind:'arc',center:p(0,0),radius:10,startAngle:350,sweepAngle:40}});const angle=20*Math.PI/180;
 h.breakEntity('arc',p(12,0),p(8*Math.cos(angle),8*Math.sin(angle)),()=> 'second');assert.equal(h.document.entities.length,2);const [a,b]=h.document.entities;assert.ok(a.kind==='arc'&&b.kind==='arc');if(a.kind==='arc'&&b.kind==='arc'){near(a.startAngle,350);near(a.sweepAngle,10);near(b.startAngle,20);near(b.sweepAngle,10);}
 const c=new History();c.execute({type:'add',entity:{id:'circle',layerId:'0',kind:'circle',center:p(0,0),radius:10}});c.breakEntity('circle',p(10,0),p(0,10),()=> 'unused');const result=c.document.entities[0];assert.equal(result.id,'circle');assert.equal(result.kind,'arc');if(result.kind==='arc'){near(result.startAngle,90);near(result.sweepAngle,270);}writeFileSync('verification/break-control.dxf',writeDxf(c.document).source);
 const reversed=new History();reversed.execute({type:'add',entity:{id:'circle',layerId:'0',kind:'circle',center:p(0,0),radius:10}});reversed.breakEntity('circle',p(0,10),p(10,0),()=> 'unused');const opposite=reversed.document.entities[0];if(opposite.kind==='arc'){near(opposite.startAngle,0);near(opposite.sweepAngle,90);}else assert.fail('expected arc');
});
test('bulged polyline slice follows curve and preserves only valid dormant terminal',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'p',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0,1),v(10,0,.75)]}});
 h.breakEntity('p',p(5,-5),p(10,0),()=> 'unused');const out=h.document.entities[0];assert.equal(out.kind,'polyline');if(out.kind==='polyline'){assert.equal(out.vertices.length,2);near(out.vertices[0].point.x,0);near(out.vertices[0].bulge,Math.SQRT2-1);near(out.vertices[1].point.x,5);near(out.vertices[1].point.y,-5);assert.equal(out.vertices[1].bulge,0);}
});
test('closed polyline removes directed traversal and opens complement',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'square',layerId:'0',kind:'polyline',closed:true,vertices:[v(0,0),v(10,0),v(10,10),v(0,10)]}});
 h.breakEntity('square',p(2,0),p(10,8),()=> 'unused');const out=h.document.entities[0];assert.equal(out.kind,'polyline');if(out.kind==='polyline'){assert.equal(out.closed,false);assert.deepEqual(out.vertices,[v(10,8),v(10,10),v(0,10),v(0,0),v(2,0)]);}
});
test('self-cross ambiguity, closed point and ID collision fail atomically with redo',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'cross',layerId:'0',kind:'polyline',closed:false,vertices:[v(-2,-2),v(2,2),v(-2,2),v(2,-2)]}});h.execute({type:'rename',name:'Changed'});h.undo();const before=h.document,revision=h.revision;
 assert.throws(()=>h.breakEntity('cross',p(0,0),undefined,()=> 'new'),/ambigu|multiple|nearest/i);assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
 const c=new History();c.execute({type:'add',entity:{id:'circle',layerId:'0',kind:'circle',center:p(0,0),radius:10}});const d=c.document;assert.throws(()=>c.breakEntity('circle',p(10,0),undefined,()=> 'new'));assert.equal(c.document,d);
 const l=new History();l.execute({type:'add',entity:line});const old=l.document;assert.throws(()=>l.breakEntity('source',p(3,0),p(7,0),()=> 'source'));assert.equal(l.document,old);
});
test('negative bulge slice preserves clockwise traversal and shallow curve is not flattened',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'p',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0,-1),v(10,0,.75)]}});h.breakEntity('p',p(5,5),p(10,0),()=> 'unused');const out=h.document.entities[0];assert.equal(out.kind,'polyline');if(out.kind==='polyline'){near(out.vertices[0].bulge,1-Math.SQRT2);near(out.vertices[1].point.x,5);near(out.vertices[1].point.y,5);}
 const shallow=new History();shallow.execute({type:'add',entity:{id:'s',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0,1e-8),v(10,0)]}});shallow.breakEntity('s',p(5,-5e-8),undefined,()=> 'other');assert.equal(shallow.document.entities.length,2);for(const e of shallow.document.entities){assert.equal(e.kind,'polyline');if(e.kind==='polyline')assert.ok(e.vertices[0].bulge>0);}
});
test('adjacent vertex tie is canonical and closed seam respects traversal',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'p',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0),v(10,0),v(10,10)]}});h.breakEntity('p',p(10,0),undefined,()=> 'second');assert.equal(h.document.entities.length,2);for(const e of h.document.entities)assert.equal(e.kind,'polyline');
 const c=new History();c.execute({type:'add',entity:{id:'s',layerId:'0',kind:'polyline',closed:true,vertices:[v(0,0),v(10,0),v(10,10),v(0,10)]}});c.breakEntity('s',p(10,10),p(0,0),()=> 'unused');const out=c.document.entities[0];assert.equal(out.kind,'polyline');if(out.kind==='polyline'){assert.equal(out.closed,false);assert.deepEqual(out.vertices,[v(0,0),v(10,0),v(10,10)]);}
});
test('major bulge half-slice retains analytic signed arc, not chord',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'m',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0,2),v(10,0)]}});h.breakEntity('m',p(5,-10),p(10,0),()=> 'unused');const out=h.document.entities[0];assert.equal(out.kind,'polyline');if(out.kind==='polyline'){near(out.vertices[0].bulge,(Math.sqrt(5)-1)/2);near(out.vertices[1].point.x,5);near(out.vertices[1].point.y,-10);}
});
test('exact circle center has no unique projection and preserves document',()=>{
 const h=new History();h.execute({type:'add',entity:{id:'circle',layerId:'0',kind:'circle',center:p(0,0),radius:5}});const before=h.document;
 assert.throws(()=>h.breakEntity('circle',p(0,0),p(0,5),()=> 'new'),/center|unique|ambigu/i);assert.equal(h.document,before);
});
