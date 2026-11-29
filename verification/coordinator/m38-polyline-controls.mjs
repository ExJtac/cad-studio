import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,relative,isAbsolute,join} from 'node:path';
const output=process.env.CAD_VERIFICATION_OUTPUT_DIR;
if(!output || !isAbsolute(output) || !relative(process.cwd(),resolve(output)).startsWith('..')) throw new Error('Set CAD_VERIFICATION_OUTPUT_DIR to an existing temporary directory outside the checkout.');
import {polylineArcByDirection,polylineArcByRadius} from '../../src/polyline-draft.ts';
import {polylineArcPoint} from '../../src/polyline.ts';
const suffix=process.argv.includes('--final')?'final':'initial';
const prefix=process.argv.find(value=>value.startsWith('--report-prefix='))?.slice('--report-prefix='.length)??'m38-polyline';
const paths=['src/curve-projection.ts','src/polyline-draft.ts','src/polyline.ts','src/path-continuation.ts','src/arc-construction.ts','src/analytic.ts','src/angles.ts','src/cad.ts','verification/coordinator/m38-polyline-oracles.json'];
const hashes=()=>paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const before=hashes(),corpus=JSON.parse(readFileSync(paths.at(-1),'utf8'));
const actuals=[],failures=[],counts={constructions:0,direction:0,radius:0,consumerPoints:0};
for(const sample of corpus.cases){try{
 const input=sample.input,expected=sample.expected;
 const actual=input.kind==='direction'?polylineArcByDirection(input.start,input.directionPoint,input.end):polylineArcByRadius(input.start,input.end,input.radius,input.clockwise);
 assert.equal(actual.kind,'arc');assert.deepEqual(actual.start,input.start);assert.deepEqual(actual.end,input.end);
 assert.ok(Math.abs(actual.bulge/expected.bulge-1)<2**-40,'independent bulge');
 assert.ok(Math.abs(Math.sign(actual.bulge)*actual.arc.sweepAngle-expected.signedDegrees)<2e-7,'directed sweep');
 const points=[0,.25,.5,.75,1].map(t=>polylineArcPoint(actual,t));
 const feature=Math.min(expected.chordLength,expected.sagitta),tolerance=feature*2**-24;
 for(let i=0;i<points.length;i++){assert.ok(Math.hypot(points[i].x-expected.points[i].x,points[i].y-expected.points[i].y)<tolerance,`consumer point ${i}`);counts.consumerPoints++;}
 actuals.push({id:sample.id,input,expected,actual,consumerPoints:points});counts.constructions++;counts[input.kind]++;
}catch(error){failures.push({id:sample.id,error:String(error)});}}
const after=hashes(),stable=JSON.stringify(before)===JSON.stringify(after);if(!stable)failures.push({id:'source-stability',error:'source changed during controls'});
writeFileSync(join(output,`${prefix}-actuals-${suffix}.log`),JSON.stringify(actuals));
const report={schemaVersion:1,method:'Independent Fraction/Decimal120 original-input circle, branch and directed tangent expectations; actual native consumer samples.',passed:counts,failed:failures.length,failures,sourceStable:stable,sourceFiles:before,sourceFilesAfter:after};
writeFileSync(join(output,`${prefix}-controls-${suffix}.json`),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({...report,sourceFiles:undefined,sourceFilesAfter:undefined,failures:failures.slice(0,25)},null,2));process.exitCode=failures.length?1:0;
