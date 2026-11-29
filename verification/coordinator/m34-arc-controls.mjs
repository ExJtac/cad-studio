import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {arcConstruction} from '../../src/arc-construction.ts';
import {arcPointAt} from '../../src/geometry.ts';
const suffix=process.argv.includes('--final')?'final':'initial';
const prefix=process.argv.find(value=>value.startsWith('--report-prefix='))?.slice('--report-prefix='.length)??'m34-arc';
const paths=['src/arc-construction.ts','src/circle.ts','src/analytic.ts','src/angles.ts','src/geometry.ts','src/cad.ts','verification/coordinator/m34-arc-oracles.json'];
const hashes=()=>paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const before=hashes(),fixtures=JSON.parse(readFileSync(paths.at(-1),'utf8'));
const actuals=[],failures=[],counts={constructions:0,threePoint:0,center:0,angle:0,chord:0,exactFitRefusals:0};
const delta=(a,b)=>Math.abs(((a-b+540)%360)-180);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
for(const sample of fixtures.cases){
 try{
  const actual=arcConstruction(sample.input),arc=actual.arc,expected=sample.expected;
  const tolerance=expected.localFeature*2**-25;
  const consumerPoints={start:arcPointAt(arc,0),middle:arcPointAt(arc,.5),end:arcPointAt(arc,1)};
  actuals.push({id:sample.id,input:sample.input,expected,actual,consumerPoints});
  assert.equal(arc.kind,'arc');assert.ok(arc.sweepAngle>0&&arc.sweepAngle<360);
  assert.deepEqual(arc.center,expected.center,'exact rounded center');assert.equal(arc.radius,expected.radius,'exact rounded radius');
  assert.ok(delta(arc.startAngle,expected.startAngle)<2e-8,'canonical heading');
  assert.ok(Math.abs(arc.sweepAngle-expected.sweepAngle)<2e-8,'native sweep');
  assert.ok(Math.abs(actual.signedSweep-expected.signedSweep)<2e-8,'signed logical sweep');
  assert.ok(distance(actual.logicalStart,expected.logicalStart)<=tolerance,'logical start');
  assert.ok(distance(actual.logicalEnd,expected.logicalEnd)<=tolerance,'logical end');
  const logicalStart=expected.signedSweep>0?consumerPoints.start:consumerPoints.end;
  const logicalEnd=expected.signedSweep>0?consumerPoints.end:consumerPoints.start;
  assert.ok(distance(logicalStart,expected.logicalStart)<=tolerance,'native logical start realization');
  assert.ok(distance(logicalEnd,expected.logicalEnd)<=tolerance,'native logical end realization');
  assert.ok(distance(consumerPoints.middle,expected.midpoint)<=tolerance,'native midpoint witness');
  if(sample.input.kind==='3p'){
   const point=sample.input.through,heading=Math.atan2(point.y-arc.center.y,point.x-arc.center.x)*180/Math.PI;
   const parameter=((heading-arc.startAngle)%360+360)%360;
   assert.ok(parameter>0&&parameter<arc.sweepAngle,'through point interior branch');
   assert.ok(Math.abs(Math.hypot(point.x-arc.center.x,point.y-arc.center.y)-arc.radius)<=tolerance,'through point incidence');
  }
  counts.constructions++;counts[sample.input.kind==='3p'?'threePoint':sample.input.kind]++;
 }catch(error){failures.push({id:sample.id,error:String(error)});}
}
for(const sample of fixtures.expectedRefusals){try{assert.throws(()=>arcConstruction(sample.input),/chord|diameter|radius|solution/i);counts.exactFitRefusals++;}catch(error){failures.push({id:sample.id,error:String(error)});}}
const after=hashes(),stable=JSON.stringify(before)===JSON.stringify(after);if(!stable)failures.push({id:'source-stability',error:'source changed during control'});
writeFileSync(`verification/coordinator/${prefix}-actuals-${suffix}.log`,JSON.stringify(actuals));
const report={schemaVersion:1,method:'Independent Fraction center/radius/branch facts and nominal Python-libm endpoint/midpoint expectations; actual native consumers separately measured.',passed:counts,failed:failures.length,failures,sourceStable:stable,sourceFiles:before,sourceFilesAfter:after};
writeFileSync(`verification/coordinator/${prefix}-controls-${suffix}.json`,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({passed:counts,failed:failures.length,failures:failures.slice(0,25),sourceStable:stable},null,2));process.exitCode=failures.length?1:0;
