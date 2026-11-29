import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {circleThroughPoints,circleFromDiameter,circleFromDiameterEndpoints} from '../../src/circle.ts';
const source=JSON.parse(readFileSync('verification/coordinator/m30-circle-oracles.json','utf8'));
const orders=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
let threePoint=0,twoPoint=0,diameter=0,extentRefusals=0,radiusTies=0;const probes=[],failures=[];
for(const sample of source.cases) {
 const points=sample.points.map(([x,y])=>({x,y}));
 if(sample.admission==='refuse_extent') {
  try {assert.throws(()=>circleThroughPoints(...points),/extent|range/i);assert.throws(()=>circleFromDiameterEndpoints(points[0],points[1]),/extent|range/i);extentRefusals+=2;}
  catch(error){failures.push({id:sample.id,error:String(error)});}
  continue;
 }
 if(sample.admission==='probe') {
  try {const actual=circleThroughPoints(...points);probes.push({id:sample.id,admitted:true,actual,expected:sample.expected});}
  catch(error){probes.push({id:sample.id,admitted:false,error:String(error),expected:sample.expected});}
  continue;
 }
 for(const [first,second] of [[points[0],points[1]],[points[1],points[0]]]) {
  try {
   const actual=circleFromDiameterEndpoints(first,second);
   assert.deepEqual(actual.center,sample.twoPointExpected.center,'2P exact rounded midpoint');
   assert.equal(actual.radius,sample.twoPointExpected.radius,'2P exact rounded radius');twoPoint++;
  }catch(error){failures.push({id:sample.id,mode:'2p',error:String(error)});}
 }
 for(const order of orders) {
  try {
   const actual=circleThroughPoints(...order.map(i=>points[i]));
   assert.deepEqual(actual.center,sample.expected.center,'exact rounded center');
   assert.equal(actual.radius,sample.expected.radius,'exact rounded radius');
   threePoint++;
  }catch(error){failures.push({id:sample.id,order,error:String(error)});}
 }
 try {
  const actual=circleFromDiameter(sample.expected.center,sample.expected.radius*2);
  assert.equal(actual.radius,sample.expected.radius);diameter++;
 }catch(error){failures.push({id:sample.id,mode:'diameter',error:String(error)});}
}
for(const [name,a,b,expected] of [['even-lower',1,-(1+Number.EPSILON),1],['even-upper',1+Number.EPSILON,-(1+2*Number.EPSILON),1+2*Number.EPSILON]]) {
 try {assert.equal(circleFromDiameterEndpoints({x:a,y:0},{x:b,y:0}).radius,expected);radiusTies++;}
 catch(error){failures.push({id:name,error:String(error)});}
}
const paths=['src/circle.ts','src/analytic.ts','verification/coordinator/m30-circle-oracles.json'];
console.log(JSON.stringify({passed:{threePoint,twoPoint,diameter,extentRefusals,radiusTies},failed:failures.length,failures,probes,sourceFiles:paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}))},null,2));
process.exitCode=failures.length?1:0;
