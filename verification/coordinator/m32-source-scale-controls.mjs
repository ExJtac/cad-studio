import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import {tangentCircle} from '../../src/tangent-circle.ts';
import {threeTangentCircle} from '../../src/three-tangent-circle.ts';
const input=(x,y,px,py)=>({source:{kind:'circle',center:{x,y},radius:1},pick:{x:px,y:py}});
const rows=[];
for(const radius of [1024,1e16]){
 const operands=[input(0,0,0,1),input(4,0,4,1)];
 if(radius===1024){const result=tangentCircle(...operands,radius);assert.equal(result.circle.center.x,2);assert.ok(Math.abs(result.circle.center.y-Math.sqrt(1025**2-4))<1e-10);rows.push({kind:'TTR',radius,admitted:true,result});}
 else {assert.throws(()=>tangentCircle(...operands,radius),/coordinate precision/i);rows.push({kind:'TTR',radius,admitted:false});}
}
for(const h of [.01,1e-16]){
 const operands=[input(-2,0,-2,-1),input(2,0,2,-1),input(0,h,0,h-1)];
 if(h===.01){const result=threeTangentCircle(...operands);assert.ok(Math.abs(result.circle.center.x)<1e-10);assert.ok(Math.abs(result.circle.center.y+199.995)<1e-10);assert.ok(Math.abs(result.circle.radius-199.005)<1e-10);rows.push({kind:'TTT',height:h,admitted:true,result});}
 else{assert.throws(()=>threeTangentCircle(...operands),/coordinate precision/i);rows.push({kind:'TTT',height:h,admitted:false});}
}
const paths=['src/tangent-circle.ts','src/three-tangent-circle.ts','src/tangent-support.ts','src/tangent-algebra.ts'];
const report={passed:4,failed:0,rows,sourceFiles:paths.map(path=>({path,sha256:crypto.createHash('sha256').update(fs.readFileSync(path)).digest('hex')}))};
fs.writeFileSync('verification/coordinator/m32-source-scale-controls-final.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:4,failed:0}));
