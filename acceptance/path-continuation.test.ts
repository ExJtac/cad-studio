import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AuthoredContinuation,continuationFrame,tangentLineFromVector } from '../src/path-continuation.ts';
import { tangentArcFromVector } from '../src/arc-construction.ts';
import { History,parseDocument,serializeDocument } from '../src/cad.ts';
const p=(x:number,y:number)=>({x,y});
const near=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<=t,`${a} != ${b}`);
const point=(a:{x:number;y:number},b:{x:number;y:number},t=1e-8)=>{near(a.x,b.x,t);near(a.y,b.y,t);};

test('line to signed tangent arcs retains physical traversal and actual terminal tangent',()=>{
 const frame=continuationFrame({kind:'line',start:p(0,0),end:p(10,0)});point(frame.point,p(10,0));
 for(const [end,center,signed] of [[p(15,5),p(10,5),90],[p(15,-5),p(10,-5),-90]] as const){
  const result=tangentArcFromVector(frame.point,end,frame.tangent);point(result.arc.center,center);near(result.arc.radius,5);point(result.logicalEnd,end);near(result.signedSweep,signed);
  const terminal=continuationFrame(result.arc,signed<0);point(terminal.point,end);
  const line=tangentLineFromVector(terminal.point,terminal.tangent,4);point(line.start,end);point(line.end,p(15,signed>0?9:-9));
 }
});

test('same canonical arc with opposite logical traversal attaches opposite native endpoint',()=>{
 const arc={kind:'arc' as const,center:p(0,0),radius:10,startAngle:0,sweepAngle:90};
 const ccw=continuationFrame(arc,false),cw=continuationFrame(arc,true);
 point(ccw.point,p(0,10));point(cw.point,p(10,0));
 point(tangentLineFromVector(ccw.point,ccw.tangent,4).end,p(-4,10));
 point(tangentLineFromVector(cw.point,cw.tangent,4).end,p(10,-4));
});

test('open polyline uses terminal directed segment, including signed bulge, not dormant terminal bulge',()=>{
 const vertex=(x:number,y:number,bulge=0)=>({point:p(x,y),bulge});
 const straight=continuationFrame({kind:'polyline',closed:false,vertices:[vertex(0,0),vertex(5,0),vertex(5,5,2)]});
 point(straight.point,p(5,5));point(tangentLineFromVector(straight.point,straight.tangent,4).end,p(5,9));
 for(const [bulge,y] of [[1,4],[-1,-4]] as const){
  const shape={kind:'polyline' as const,closed:false,vertices:[vertex(0,0,bulge),vertex(10,0,2)]};
  const f=continuationFrame(shape);point(f.point,p(10,0));point(tangentLineFromVector(f.point,f.tangent,4).end,p(10,y));
 }
 assert.throws(()=>continuationFrame({kind:'polyline',closed:true,vertices:[vertex(0,0),vertex(5,0),vertex(5,5)]}),/closed|open|continue/i);
});

test('exact tiny signed line component survives long tangent displacement or explicitly refuses',()=>{
 const source={kind:'line' as const,start:p(0,0),end:p(1e20,-Math.PI/180)};
 const frame=continuationFrame(source);let shape:ReturnType<typeof tangentLineFromVector>;
 try{shape=tangentLineFromVector(frame.point,frame.tangent,1e20);}catch(error){assert.match(String(error),/precision|represent|nearer/i);return;}
 near(shape.end.x,2e20,1e6);near(shape.end.y,-2*Math.PI/180,1e-14);
});

test('nonpositive lengths and collinear arc continuation reject without damaging History',()=>{
 const frame=continuationFrame({kind:'line',start:p(0,0),end:p(10,0)});
 for(const length of [0,-1,Infinity])assert.throws(()=>tangentLineFromVector(frame.point,frame.tangent,length));
 assert.throws(()=>tangentArcFromVector(frame.point,p(20,0),frame.tangent),/parallel|collinear|finite|tangent/i);
 const h=new History();h.execute({type:'add',entity:{kind:'line',id:'a',layerId:'0',start:p(0,0),end:p(10,0)}});h.execute({type:'rename',name:'Changed'});h.undo();
 const before=h.document,revision=h.revision;assert.throws(()=>h.execute({type:'add',entity:{kind:'line',id:'bad',layerId:'0',start:p(0,0),end:p(0,0)}}));
 assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);assert.deepEqual(parseDocument(serializeDocument(h.document)),h.document);
});

test('session authority follows immutable source identity and visibility, never document order',()=>{
 const h=new History();h.execute({type:'add',entity:{kind:'line',id:'a',layerId:'0',start:p(0,0),end:p(10,0)}});
 const owner=new AuthoredContinuation();assert.equal(owner.current(h.document),undefined);
 const admitted=h.document.entities[0];owner.record(admitted);assert.equal(owner.current(h.document)?.entity,admitted);
 h.execute({type:'rename',name:'Changed'});assert.equal(owner.current(h.document)?.entity,admitted);
 h.execute({type:'put-layer',layer:{...h.document.layers[0],visible:false}});assert.equal(owner.current(h.document),undefined);
 h.undo();assert.equal(owner.current(h.document),undefined,'undo must not resurrect pruned authority');
 owner.record(admitted);h.execute({type:'edit-geometry',id:'a',geometry:{kind:'line',start:p(0,0),end:p(20,0)}});
 assert.equal(owner.current(h.document),undefined);h.undo();assert.equal(owner.current(h.document),undefined);
 owner.record(h.document.entities[0]);h.execute({type:'add',entity:{kind:'circle',id:'c',layerId:'0',center:p(0,0),radius:1}});
 assert.equal(owner.current(h.document)?.entity.id,'a');owner.record(h.document.entities.find(e=>e.id==='c'));assert.equal(owner.current(h.document),undefined);
});

test('reverse polyline bulge traversal and off-rim arc direction use actual terminal geometry',async()=>{
 const v=(x:number,y:number,bulge=0)=>({point:p(x,y),bulge});
 for(const [bulge,y] of [[-1,4],[1,-4]] as const){
  const frame=continuationFrame({kind:'polyline',closed:false,vertices:[v(10,0,bulge),v(0,0,9)]});
  point(frame.point,p(0,0));point(tangentLineFromVector(frame.point,frame.tangent,4).end,p(0,y));
 }
 const {arcConstruction}=await import('../src/arc-construction.ts');
 const constructed=arcConstruction({kind:'center',center:p(0,0),start:p(10,0),endDirection:p(0,5)});
 const terminal=continuationFrame(constructed.arc,false);
 point(terminal.point,p(0,10));point(tangentLineFromVector(terminal.point,terminal.tangent,4).end,p(-4,10));
});
