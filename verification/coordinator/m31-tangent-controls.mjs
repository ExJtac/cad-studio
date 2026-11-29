import fs from 'node:fs';
import crypto from 'node:crypto';
import { tangentCircle } from '../../src/tangent-circle.ts';
const data = JSON.parse(fs.readFileSync(new URL('./m31-tangent-oracles.json', import.meta.url)));
const failures = [], actuals = [];
let passed = 0, refusals = 0;
const reverse = operand => operand.source.kind === 'line' ? { ...operand, source: { ...operand.source, start: operand.source.end, end: operand.source.start } } : operand;
function near(actual, expected, radius, label) {
  const error = Math.hypot(actual.x - expected.x, actual.y - expected.y) / radius;
  if (!(error <= Math.sqrt(Number.EPSILON))) throw Error(`${label} normalized error ${error}: ${JSON.stringify({actual, expected})}`);
}
for (const item of data.cases) {
  for (const firstReversed of item.first.source.kind === 'line' ? [false,true] : [false]) {
    for (const secondReversed of item.second.source.kind === 'line' ? [false,true] : [false]) {
      for (const swapped of [false,true]) {
        let a=firstReversed?reverse(item.first):item.first;
        let b=secondReversed?reverse(item.second):item.second;
        if (swapped) [a,b]=[b,a];
        const id = `${item.id};reverse=${firstReversed},${secondReversed};swap=${swapped}`;
        try {
          const actual=tangentCircle(a,b,item.radius);
          if(actual.circle.radius!==item.radius || actual.locus!==item.expected.locus) throw Error('radius or locus differs');
          near(actual.circle.center,item.expected.center,item.radius,'center');
          for(let i=0;i<2;i++) near(actual.contacts[i],item.expected.contacts[swapped?1-i:i],item.radius,'contact'+i);
          actuals.push({id,first:a,second:b,radius:item.radius,actual});
          passed++;
        } catch(error) { failures.push({id,error:String(error)}); }
      }
    }
  }
}
for (const item of data.degeneracies) {
  try {
    tangentCircle({source:item.first,pick:item.picks?.[0]??{x:0,y:0}},{source:item.second,pick:item.picks?.[1]??{x:0,y:0}},item.radius);
    failures.push({id:item.id,error:'Expected refusal but admitted'});
  } catch(error) {
    const expected=item.expected==='ambiguous'?/equally close|ambigui/i:/no circle|no solution/i;
    if(expected.test(String(error))) refusals++;else failures.push({id:item.id,error:String(error)});
  }
}
const paths=['src/tangent-circle.ts','src/analytic.ts','src/circle.ts','verification/coordinator/m31-tangent-oracles.json'];
const report={passed,refusals,failed:failures.length,failures,sourceFiles:paths.map(path=>({path,sha256:crypto.createHash('sha256').update(fs.readFileSync(path)).digest('hex')}))};
fs.writeFileSync(process.argv[2]??'verification/coordinator/m31-tangent-controls-initial.json',JSON.stringify(report,null,2)+'\n');
fs.writeFileSync('verification/coordinator/m31-tangent-actuals.log',JSON.stringify(actuals,null,2)+'\n');
console.log(JSON.stringify(report));
process.exitCode=failures.length?1:0;
