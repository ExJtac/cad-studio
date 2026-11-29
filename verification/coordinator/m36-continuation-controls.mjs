import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {continuationFrame,tangentLineFromVector} from '../../src/path-continuation.ts';
import {tangentArcFromVector} from '../../src/arc-construction.ts';
import {arcPointAt} from '../../src/geometry.ts';
const suffix=process.argv.includes('--final')?'final':'initial';
const prefix=process.argv.find(arg=>arg.startsWith('--report-prefix='))?.split('=')[1]??'m36-continuation';
const paths=['src/path-continuation.ts','src/arc-construction.ts','src/polyline.ts','src/angles.ts','src/analytic.ts','src/geometry.ts','src/cad.ts','verification/coordinator/m36-continuation-oracles.json'];
const hashes=()=>paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const before=hashes(),fixtures=JSON.parse(readFileSync(paths.at(-1),'utf8'));
const actuals=[],failures=[],counts={terminalFrames:0,exactTangentDirections:0,tangentLines:0,tangentArcs:0,closedRefusals:0};
const frames=new Map();
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
for(const source of fixtures.sources){try{
 const frame=continuationFrame(source.shape,source.clockwise);frames.set(source.id,frame);
 assert.equal(frame.kind,source.shape.kind);
 const point=source.shape.kind==='arc'?arcPointAt(source.shape,source.clockwise?0:1):source.shape.kind==='line'?source.shape.end:source.shape.vertices.at(-1).point;
 assert.deepEqual(frame.point,point,'actual consumer attachment');
 assert.ok(dist(frame.point,source.terminal)<=source.expectedLineLength*2**-25,'independent terminal');
 if(source.exactTangent){const x=BigInt(source.exactTangent.x),y=BigInt(source.exactTangent.y);assert.equal(frame.tangent.x*y-frame.tangent.y*x,0n,'exact represented tangent parallelism');assert.ok(frame.tangent.x*x+frame.tangent.y*y>0n,'directed orientation');counts.exactTangentDirections++;}
 counts.terminalFrames++;
 const line=tangentLineFromVector(frame.point,frame.tangent,source.expectedLineLength);
 assert.deepEqual(line.start,frame.point);assert.ok(dist(line.end,source.expectedLineEnd)<=source.expectedLineLength*2**-25,'independent line endpoint');
 assert.ok(Math.abs(dist(line.start,line.end)/source.expectedLineLength-1)<2**-25,'length realization');
 actuals.push({kind:'line',id:source.id,source,actual:line});counts.tangentLines++;
}catch(error){failures.push({id:source.id,error:String(error)});}}
for(const sample of fixtures.cases){try{
 const frame=frames.get(sample.sourceId);assert.ok(frame,'source frame');
 const actual=tangentArcFromVector(frame.point,sample.end,frame.tangent),expected=sample.expected,arc=actual.arc,tolerance=expected.localScale*2**-24;
 assert.ok(dist(arc.center,expected.center)<tolerance,'independent center');
 assert.ok(Math.abs(arc.radius-expected.radius)<tolerance,'independent radius');
 assert.ok(Math.abs(actual.signedSweep-expected.signedSweep)<2e-7,'directed sweep');
 const start=arcPointAt(arc,actual.signedSweep>0?0:1),end=arcPointAt(arc,actual.signedSweep>0?1:0);
 assert.ok(dist(start,frame.point)<tolerance,'attachment realization');assert.ok(dist(end,sample.end)<tolerance,'requested endpoint');
 actuals.push({kind:'arc',id:sample.id,sourceId:sample.sourceId,expected,start:frame.point,end:sample.end,actual});counts.tangentArcs++;
}catch(error){failures.push({id:sample.id,error:String(error)});}}
for(const source of fixtures.sources.filter(s=>s.shape.kind==='polyline')){try{assert.throws(()=>continuationFrame({...source.shape,closed:true}),/closed/i);counts.closedRefusals++;}catch(error){failures.push({id:source.id+'_closed',error:String(error)});}}
const after=hashes(),stable=JSON.stringify(before)===JSON.stringify(after);if(!stable)failures.push({id:'source-stability',error:'source changed during control'});
writeFileSync(`verification/coordinator/${prefix}-actuals-${suffix}.log`,JSON.stringify(actuals));
const report={schemaVersion:1,method:'Independent Fraction LINE/bulge direction and rational circle equations; Decimal120 native-ARC expected terminals. Actual consumer attachments checked separately.',passed:counts,failed:failures.length,failures,sourceStable:stable,sourceFiles:before,sourceFilesAfter:after};
writeFileSync(`verification/coordinator/${prefix}-controls-${suffix}.json`,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({...report,sourceFiles:undefined,sourceFilesAfter:undefined,failures:failures.slice(0,20)},null,2));process.exitCode=failures.length?1:0;
