import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {arcConstruction} from '../../src/arc-construction.ts';
import {arcPointAt} from '../../src/geometry.ts';
const suffix=process.argv.includes('--final')?'final':'initial';
const prefix=process.argv.find(arg=>arg.startsWith('--report-prefix='))?.split('=')[1]??'m35-endpoint-arc';
const paths=['src/arc-construction.ts','src/circle.ts','src/analytic.ts','src/angles.ts','src/geometry.ts','src/cad.ts','verification/coordinator/m35-endpoint-arc-oracles.json'];
const hashes=()=>paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const before=hashes(),fixtures=JSON.parse(readFileSync(paths.at(-1),'utf8'));
const actuals=[],failures=[],probes=[],counts={constructions:0,radius:0,'end-angle':0,tangent:0,exactRefusals:0};
const delta=(a,b)=>Math.abs(((a-b+540)%360)-180);
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
for(const sample of fixtures.cases){
 try{
  const actual=arcConstruction(sample.input),arc=actual.arc,expected=sample.expected;
  const tolerance=expected.localFeature*2**-24;
  const consumerPoints={start:arcPointAt(arc,0),middle:arcPointAt(arc,.5),end:arcPointAt(arc,1)};
  actuals.push({id:sample.id,input:sample.input,expected,actual,consumerPoints});
  assert.equal(arc.kind,'arc');assert.ok(arc.sweepAngle>0&&arc.sweepAngle<360);
  if(sample.exactCenter)assert.deepEqual(arc.center,expected.center,'exact rounded radical center');
  else assert.ok(distance(arc.center,expected.center)<=tolerance,'nominal center');
  assert.ok(Math.abs(arc.radius/expected.radius-1)<2**-40,'radius');
  assert.ok(delta(arc.startAngle,expected.startAngle)<2e-8,'canonical heading');
  assert.ok(Math.abs(arc.sweepAngle-expected.sweepAngle)<2e-8,'native sweep');
  assert.ok(Math.abs(actual.signedSweep-expected.signedSweep)<2e-8,'signed logical sweep');
  assert.deepEqual(actual.logicalStart,sample.input.start);assert.deepEqual(actual.logicalEnd,sample.input.end);
  const logicalStart=expected.signedSweep>0?consumerPoints.start:consumerPoints.end;
  const logicalEnd=expected.signedSweep>0?consumerPoints.end:consumerPoints.start;
  assert.ok(distance(logicalStart,expected.logicalStart)<=tolerance,'native logical start realization');
  assert.ok(distance(logicalEnd,expected.logicalEnd)<=tolerance,'native logical end realization');
  assert.ok(distance(consumerPoints.middle,expected.midpoint)<=tolerance,'native midpoint witness');
  if(sample.input.kind==='tangent'){
   const heading=(arc.startAngle+(actual.signedSweep<0?arc.sweepAngle:0)+(actual.signedSweep<0?-90:90));
   assert.ok(delta(heading,sample.input.direction)<2e-8,'actual initial tangent heading');
   assert.ok(actual.initialTangent,'named tangent fact');
  }
  counts.constructions++;counts[sample.input.kind]++;
 }catch(error){failures.push({id:sample.id,error:String(error)});}
}
for(const sample of fixtures.refusals){try{assert.throws(()=>arcConstruction(sample.input),sample.input.kind==='radius'?/farther.*diameter|larger radius/i:/parallel.*chord|no finite arc/i);counts.exactRefusals++;}catch(error){failures.push({id:sample.id,error:String(error)});}}
for(const sample of fixtures.probes){try{probes.push({...sample,status:'admitted',actual:arcConstruction(sample.input)});}catch(error){assert.match(String(error),/precision|numeric range/i);probes.push({...sample,status:'native_precision_refusal',error:String(error)});}}
const after=hashes(),stable=JSON.stringify(before)===JSON.stringify(after);if(!stable)failures.push({id:'source-stability',error:'source changed during control'});
writeFileSync(`verification/coordinator/${prefix}-actuals-${suffix}.log`,JSON.stringify(actuals));
const report={schemaVersion:1,method:'Exact Fraction fit/radical center and independent Decimal150 endpoint-mode expectations; native consumer endpoint/midpoint/tangent checks.',passed:counts,failed:failures.length,failures,probes,sourceStable:stable,sourceFiles:before,sourceFilesAfter:after};
writeFileSync(`verification/coordinator/${prefix}-controls-${suffix}.json`,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({passed:counts,failed:failures.length,failures:failures.slice(0,25),probes,sourceStable:stable},null,2));process.exitCode=failures.length?1:0;
