import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,relative,isAbsolute,join} from 'node:path';
const output=process.env.CAD_VERIFICATION_OUTPUT_DIR;
if(!output || !isAbsolute(output) || !relative(process.cwd(),resolve(output)).startsWith('..')) throw new Error('Set CAD_VERIFICATION_OUTPUT_DIR to an existing temporary directory outside the checkout.');
import {polylineArcByCenterRay,polylineArcByCenterAngle,polylineArcByCenterChord} from '../../src/polyline-draft.ts';
import {polylineArcPoint} from '../../src/polyline.ts';
const suffix=process.argv.includes('--final')?'final':'initial';
const paths=['src/curve-projection.ts','src/polyline-draft.ts','src/polyline.ts','src/path-continuation.ts','src/arc-construction.ts','src/analytic.ts','src/angles.ts','src/cad.ts','verification/coordinator/m39-centered-oracles.json'];
const hashes=()=>paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const before=hashes(),corpus=JSON.parse(readFileSync(paths.at(-1),'utf8')),actuals=[],failures=[],counts={constructions:0,ray:0,angle:0,chord:0,consumerPoints:0};
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
for(const sample of corpus.cases){try{
 const input=sample.input,expected=sample.expected;
 const actual=input.kind==='ray'?polylineArcByCenterRay(input.start,input.center,input.endDirection,input.clockwise):input.kind==='angle'?polylineArcByCenterAngle(input.start,input.center,input.angle):polylineArcByCenterChord(input.start,input.center,input.chord,input.clockwise);
 assert.equal(actual.kind,'arc');assert.deepEqual(actual.start,input.start);
 assert.ok(distance(actual.end,expected.end)<=expected.radius*2**-26,'independent projected/rotated endpoint');
 assert.ok(distance(actual.arc.center,input.center)<=expected.radius*2**-26,'consumer center');
 assert.ok(Math.abs(actual.bulge/expected.bulge-1)<2**-24,'original-input bulge');
 assert.ok(Math.abs(Math.sign(actual.bulge)*actual.arc.sweepAngle-expected.signedDegrees)<2e-6,'directed sweep');
 const points=[0,.25,.5,.75,1].map(t=>polylineArcPoint(actual,t));
 for(let i=0;i<points.length;i++){assert.ok(distance(points[i],expected.points[i])<expected.radius*2**-24,`original-circle point ${i}`);counts.consumerPoints++;}
 actuals.push({id:sample.id,input,expected,actual,consumerPoints:points});counts.constructions++;counts[input.kind]++;
}catch(error){failures.push({id:sample.id,error:String(error)});}}
const after=hashes(),stable=JSON.stringify(before)===JSON.stringify(after);if(!stable)failures.push({id:'source-stability',error:'source changed during controls'});
writeFileSync(join(output,`m39-centered-actuals-${suffix}.log`),JSON.stringify(actuals));
const report={schemaVersion:1,method:'Independent original-input Fraction/Decimal120 endpoint, centered circle, signed bulge and directed branch expectations; actual native consumer samples.',passed:counts,failed:failures.length,failures,sourceStable:stable,sourceFiles:before,sourceFilesAfter:after};
writeFileSync(join(output,`m39-centered-controls-${suffix}.json`),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({...report,sourceFiles:undefined,sourceFilesAfter:undefined,failures:failures.slice(0,30)},null,2));process.exitCode=failures.length?1:0;
