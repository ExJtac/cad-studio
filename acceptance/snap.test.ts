import {test} from 'node:test';import assert from 'node:assert/strict';import {snapCandidates} from '../src/cad.ts';
const close=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);
test('typed arc midpoint follows CCW arc and polyline midpoints follow each segment',()=>{
 const arc={kind:'arc' as const,id:'a',layerId:'0',center:{x:0,y:0},radius:10,startAngle:0,sweepAngle:90};
 const a=snapCandidates(arc).filter(c=>c.mode==='midpoint');assert.equal(a.length,1);close(a[0].point.x,Math.sqrt(50));close(a[0].point.y,Math.sqrt(50));
 const poly={kind:'polyline' as const,id:'p',layerId:'0',closed:false,vertices:[{x:0,y:0},{x:10,y:0},{x:10,y:4}].map(point=>({point,bulge:0}))};
 assert.deepEqual(snapCandidates(poly).filter(c=>c.mode==='midpoint').map(c=>c.point),[{x:5,y:0},{x:10,y:2}]);
});
