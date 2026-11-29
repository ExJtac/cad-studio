import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {continuationFrame,tangentLineFromVector} from '../../src/path-continuation.ts';
import {tangentArcFromVector} from '../../src/arc-construction.ts';
const prefix=process.argv.find(arg=>arg.startsWith('--report-prefix='))?.split('=')[1]??'m36-continuation';
const paths=['src/polyline.ts','src/path-continuation.ts','src/arc-construction.ts','src/analytic.ts','src/angles.ts'];
const hash=()=>paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const before=hash(),checks=[];
function run(id,work){try{checks.push({id,passed:true,result:work()});}catch(error){checks.push({id,passed:false,error:String(error)});}}
for(const [x,y] of [[1e20,.017453292519943295],[1e308,1e-100],[1e-200,1e-300],[1e-300,1e-320]])for(const sign of [1,-1])run(`tiny-component_${x}_${sign*y}`,()=>{
 const source={kind:'line',start:{x:-x,y:-sign*y},end:{x:0,y:0}},frame=continuationFrame(source);
 const line=tangentLineFromVector(frame.point,frame.tangent,x);
 assert.equal(line.end.x,x);assert.equal(line.end.y,sign*y,'tiny component retained through normalization');return line;
});
for(const sign of [1,-1])run(`transverse-collapse_${sign}`,()=>{
 const source={kind:'line',start:{x:-1e20,y:1-sign*2**-50},end:{x:0,y:1}},frame=continuationFrame(source);
 assert.throws(()=>tangentLineFromVector(frame.point,frame.tangent,1),/precision/);const control=tangentLineFromVector(frame.point,frame.tangent,1e20);
 assert.equal(control.end.x,1e20);assert.equal(control.end.y,1+sign*2**-50);return control;
});
run('true-collinearity',()=>{assert.throws(()=>tangentArcFromVector({x:0,y:0},{x:10,y:0},{x:1n,y:0n}),/parallel.*chord|no finite arc/i);return 'refused';});
run('zero-terminal-vector',()=>{assert.throws(()=>tangentLineFromVector({x:0,y:0},{x:0n,y:0n},1),/direction/);return 'refused';});
for(const value of [0,-1,Infinity,NaN])run(`invalid-length_${value}`,()=>{assert.throws(()=>tangentLineFromVector({x:0,y:0},{x:1n,y:0n},value),/positive/);return 'refused';});
const after=hash(),stable=JSON.stringify(before)===JSON.stringify(after);assert.ok(stable);
const report={method:'Directed tiny components preserved even where a normalized binary64 unit component underflows; component collapse refusal paired with representable same-source control.',passed:checks.filter(x=>x.passed).length,failed:checks.filter(x=>!x.passed).length,checks,sourceStable:stable,sourceFiles:before};
writeFileSync(`verification/coordinator/${prefix}-precision.json`,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report,null,2));process.exitCode=report.failed?1:0;
