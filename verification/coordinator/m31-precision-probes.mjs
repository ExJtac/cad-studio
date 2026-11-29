import fs from 'node:fs';
import crypto from 'node:crypto';
import {tangentCircle} from '../../src/tangent-circle.ts';
const cases=JSON.parse(fs.readFileSync('verification/coordinator/m31-shallow-oracles.json'));
const results=[],failures=[];
function check(id,action,expectedAdmission,checkResult=()=>{}) {
  try {
    const result=action();
    if(expectedAdmission!=='accepted') throw Error('Unexpected admission');
    checkResult(result);results.push({id,result});
  } catch(error) {
    if(expectedAdmission==='precision_refusal' && /available coordinate precision/i.test(String(error))) results.push({id,error:String(error)});
    else failures.push({id,error:String(error)});
  }
}
for(const c of cases)check(c.id,()=>tangentCircle(c.first,c.second,c.radius),c.expectedAdmission,result=>{
  if(Math.hypot(result.circle.center.x-c.expected.center.x,result.circle.center.y-c.expected.center.y)>c.radius*Math.sqrt(Number.EPSILON))throw Error('Center differs');
});
for(const radius of [1,4])check('translated-'+radius,()=>tangentCircle(
 {source:{kind:'line',start:{x:1e16,y:0},end:{x:1e16+20,y:0}},pick:{x:1e16+4,y:0}},
 {source:{kind:'line',start:{x:1e16,y:-10},end:{x:1e16,y:10}},pick:{x:1e16,y:4}},radius),radius===1?'precision_refusal':'accepted',result=>{
 if(result.circle.center.x!==1e16+4 || result.circle.center.y!==4 || result.circle.radius!==4)throw Error('Translated control differs');
});
const paths=['src/tangent-circle.ts','src/analytic.ts','src/circle.ts','verification/coordinator/m31-shallow-oracles.json'];
const report={passed:results.length,failed:failures.length,results,failures,sourceFiles:paths.map(path=>({path,sha256:crypto.createHash('sha256').update(fs.readFileSync(path)).digest('hex')}))};
fs.writeFileSync(process.argv[2]??'verification/coordinator/m31-precision-probes-reviewed.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({passed:results.length,failed:failures.length,failures}));process.exitCode=failures.length?1:0;
