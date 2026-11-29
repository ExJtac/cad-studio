import fs from 'node:fs';
import crypto from 'node:crypto';
import {threeTangentCircle} from '../../src/three-tangent-circle.ts';
const nominal=process.argv.includes('--nominal');
const oraclePath=nominal?'verification/coordinator/m32-irrational-support-oracles.json':'verification/coordinator/m32-three-tangent-oracles.json';
const corpus=JSON.parse(fs.readFileSync(oraclePath));
const paths=['src/three-tangent-circle.ts','src/tangent-algebra.ts','src/tangent-support.ts','src/tangent-circle.ts','src/analytic.ts',oraclePath];
const hashes=()=>paths.map(path=>({path,sha256:crypto.createHash('sha256').update(fs.readFileSync(path)).digest('hex')}));
const sourceFilesAtStart=hashes();
const began=performance.now();
const permutations=[[0,1,2],[0,2,1],[1,0,2],[1,2,0],[2,0,1],[2,1,0]];
const selected=process.argv.includes('--base')?corpus.cases.filter(c=>c.id.endsWith('-base')):corpus.cases;
const failures=[],actuals=[];
let passed=0;
function checkPoint(actual,expected,radius,label){
 const error=Math.hypot(actual.x-expected.x,actual.y-expected.y)/radius;
 if(!(error<=Math.sqrt(Number.EPSILON)))throw Error(`${label} relative error ${error}`);
}
for(const item of selected){
 for(const reversed of item.operands.some(o=>o.source.kind==='line')?[false,true]:[false]){
  const operands=item.operands.map(o=>reversed&&o.source.kind==='line'?{...o,source:{...o.source,start:o.source.end,end:o.source.start}}:o);
  for(const order of permutations){
   const id=item.id+';reverse='+reversed+';order='+order.join(',');
   try{
    const inputs=order.map(i=>operands[i]);const actual=threeTangentCircle(...inputs);
    checkPoint(actual.circle.center,item.expected.center,item.expected.radius,'center');
    if(Math.abs(actual.circle.radius-item.expected.radius)/item.expected.radius>Math.sqrt(Number.EPSILON))throw Error('radius differs');
    order.forEach((sourceIndex,i)=>{const source=operands[sourceIndex].source;const local=source.kind==='circle'?Math.min(item.expected.radius,source.radius):item.expected.radius;checkPoint(actual.contacts[i],item.expected.contacts[sourceIndex],local,'contact'+i);});
    passed++;actuals.push({id,inputs,actual});
   }catch(error){failures.push({id,error:String(error)});}
  }
 }
}
const sourceFiles=hashes();
const sourceStable=JSON.stringify(sourceFiles)===JSON.stringify(sourceFilesAtStart);
const report={passed,failed:failures.length,failures,sourceFilesAtStart,sourceFiles,sourceStable,elapsedMs:performance.now()-began};
const phase=process.argv.includes('--final')?'final':'initial';
const name=nominal?'nominal-'+phase:process.argv.includes('--base')?'base':phase;
fs.writeFileSync('verification/coordinator/m32-three-tangent-controls-'+name+'.json',JSON.stringify(report,null,2)+'\n');
fs.writeFileSync('verification/coordinator/m32-three-tangent-actuals-'+name+'.log',JSON.stringify(actuals,null,2)+'\n');
console.log(JSON.stringify({passed,failed:failures.length,failures:failures.slice(0,12)}));process.exitCode=failures.length||!sourceStable?1:0;
