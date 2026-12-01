import {test} from 'node:test';
import assert from 'node:assert/strict';
import {History,parseDocument,serializeDocument} from './cad.ts';
import {createControlSpline,splineDomain,splinePoint} from './spline.ts';
import {trimGeometry,extendGeometry} from './edge-edits.ts';
import {extendSplineGeometry} from './spline-edge-edits.ts';
const p=(x:number,y:number)=>({x,y});
const segment=(a:{x:number;y:number},b:{x:number;y:number})=>createControlSpline([a,b],1);
const quarter=()=>createControlSpline([p(1,0),p(1,1),p(0,1)],2,{weights:[1,Math.SQRT1_2,1]});
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);

test('spline pair Trim retains rational original and public History identities',()=>{
 const h=new History();h.execute([{type:'add',entity:{...quarter(),id:'target',layerId:'0'}},{type:'add',entity:{...segment(p(.5,0),p(.5,2)),id:'a',layerId:'0'}},{type:'add',entity:{...segment(p(Math.sqrt(3)/2,0),p(Math.sqrt(3)/2,2)),id:'b',layerId:'0'}}]);
 const before=h.document;h.execute({type:'trim',targetId:'target',boundaryIds:['a','b'],pick:p(Math.SQRT1_2,Math.SQRT1_2),splitId:'second'});
 const edited=h.document,first=edited.entities.find(e=>e.id==='target'),last=edited.entities.find(e=>e.id==='second');assert.ok(first?.kind==='spline'&&last?.kind==='spline');
 for(const piece of [first,last]){if(piece?.kind!=='spline')throw Error('Expected spline');const [a,b]=splineDomain(piece);for(const t of [0,.25,.5,.75,1]){const q=splinePoint(piece,a+t*(b-a));near(q.x*q.x+q.y*q.y,1);}}
 assert.deepEqual(parseDocument(serializeDocument(edited)),edited);h.undo();assert.deepEqual(h.document,before);h.redo();assert.deepEqual(h.document,edited);
});

test('spline Extend meets finite spline boundary with straight tangent and original locus',()=>{
 const source=quarter(),boundary=segment(p(-1,0),p(-1,2));const result=extendSplineGeometry(source,[boundary],'end');
 const map=result.intervals[0];for(const t of [0,.25,.5,.75,1]){const a=splinePoint(source,map.source[0]+t*(map.source[1]-map.source[0])),b=splinePoint(result.spline,map.output[0]+t*(map.output[1]-map.output[0]));near(a.x,b.x);near(a.y,b.y);const q=splinePoint(result.spline,result.extension[0]+t*(result.extension[1]-result.extension[0]));near(q.y,1);}
 const end=splinePoint(result.spline,result.extension[1]);near(end.x,-1);near(end.y,1);
 assert.throws(()=>extendGeometry(source,[segment(p(-1,-2),p(-1,0))],'end'));
});

test('true overlapping spline supports refuse without consuming History or redo',()=>{
 const h=new History();h.execute([{type:'add',entity:{...segment(p(0,0),p(10,0)),id:'target',layerId:'0'}},{type:'add',entity:{...segment(p(3,0),p(7,0)),id:'boundary',layerId:'0'}}]);h.execute({type:'rename',name:'temporary'});h.undo();const before=h.document,revision=h.revision;
 assert.throws(()=>h.execute({type:'trim',targetId:'target',boundaryIds:['boundary'],pick:p(2,0),splitId:'unused'}));assert.equal(h.document,before);assert.equal(h.revision,revision);assert.equal(h.canRedo,true);
});

test('Extend selects nearest of two finite quadratic spline contacts',()=>{
 const target=segment(p(0,0),p(1,0));const boundary=createControlSpline([p(2,-1),p(3,2),p(4,-1)],2);
 const result=extendSplineGeometry(target,[boundary],'end');const end=splinePoint(result.spline,result.extension[1]);near(end.x,3-1/Math.sqrt(3));near(end.y,0);
});

test('isolated tangency cuts once; nearby true gap has no cut',()=>{
 const target=segment(p(-2,0),p(2,0));const tangent=createControlSpline([p(-1,1),p(0,-1),p(1,1)],2);
 const pieces=trimGeometry(target,[tangent],p(-1,0));assert.equal(pieces.length,1);assert.equal(pieces[0].kind,'spline');
 if(pieces[0].kind!=='spline')throw Error('Expected spline');const [a,b]=splineDomain(pieces[0]);near(splinePoint(pieces[0],a).x,0);near(splinePoint(pieces[0],b).x,2);
 const miss=createControlSpline([p(-1,1.001),p(0,-.999),p(1,1.001)],2);assert.throws(()=>trimGeometry(target,[miss],p(-1,0)));
});

test('reversed identical boundary witnesses coalesce at one finite cut',()=>{
 const target=segment(p(0,0),p(10,0)),first=segment(p(5,-2),p(5,2)),reverse=segment(p(5,2),p(5,-2));
 const pieces=trimGeometry(target,[first,reverse],p(2,0));assert.equal(pieces.length,1);assert.equal(pieces[0].kind,'spline');
 if(pieces[0].kind!=='spline')throw Error('Expected spline');const [a,b]=splineDomain(pieces[0]);near(splinePoint(pieces[0],a).x,5);near(splinePoint(pieces[0],b).x,10);
});

test('overlap only on an unselected disconnected component does not block Trim',()=>{
 const target=createControlSpline([p(0,0),p(2,0),p(10,0),p(12,0)],1,{knots:[0,0,.5,.5,1,1]});
 const cut=segment(p(1,-1),p(1,1)),overlap=segment(p(11,0),p(13,0));
 const only=trimGeometry(target,[cut],p(.25,0)),mixed=trimGeometry(target,[cut,overlap],p(.25,0));assert.deepEqual(mixed,only);
 assert.equal(mixed.length,1);assert.equal(mixed[0].kind,'spline');if(mixed[0].kind!=='spline')throw Error('Expected spline');
 const [a,b]=splineDomain(mixed[0]);near(a,.25);near(b,1);near(splinePoint(mixed[0],.75).x,11);
 assert.throws(()=>trimGeometry(target,[cut,overlap],p(10.5,0)),/overlap|coincid/i);
});


test('native conic overlap on unreachable component preserves selected Trim',()=>{
 const target=createControlSpline([p(0,0),p(2,0),p(10,0),p(12,0)],1,{knots:[0,0,.5,.5,1,1]});
 const cut=segment(p(1,-1),p(1,1)),overlap={kind:'line' as const,start:p(11,0),end:p(13,0)};
 assert.deepEqual(trimGeometry(target,[cut,overlap],p(.25,0)),trimGeometry(target,[cut],p(.25,0)));
 assert.throws(()=>trimGeometry(target,[cut,overlap],p(10.5,0)),/overlap|coincid/i);
});
