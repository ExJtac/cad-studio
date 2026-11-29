import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {arcConstruction} from '../../src/arc-construction.ts';
const zero={x:0,y:0},angle=(radius,value)=>({kind:'angle',center:zero,start:{x:radius,y:0},angle:value});
const samples=[...[[4,true],[10,true],[16,true],[20,true],[24,false],[28,false]].map(([k,admit])=>({id:`shallow-dyadic-${k}`,admit,definition:{kind:'3p',start:{x:-1,y:0},through:{x:0,y:2**-k},end:{x:1,y:0}},height:2**-k})),
 {id:'small-angle-working',admit:true,definition:angle(10,.01)},
 {id:'small-angle-unrepresentable',admit:false,definition:angle(10,.0001)},
 {id:'near-full-working',admit:true,definition:angle(10,359.9999)},
 {id:'near-full-clockwise-working',admit:true,definition:angle(10,-359.9999)},
 {id:'large-radius-working',admit:true,definition:angle(8e307,30)},
 {id:'small-radius-working',admit:true,definition:angle(2**-1000,90)},
 {id:'subnormal-curvature-refusal',admit:false,definition:angle(2**-1060,90)},
 {id:'exact-radius-oversize',admit:false,definition:{kind:'chord',center:zero,start:{x:1,y:1},chord:2*Math.SQRT2}},
 {id:'near-semicircle-native-rounding',admit:true,definition:{kind:'chord',center:zero,start:{x:-5,y:-(2**-51)},chord:10}}
];
const reports=[],failures=[];
for(const sample of samples)try{
 if(!sample.admit){assert.throws(()=>arcConstruction(sample.definition),/precision|diameter|geometry|chord/i);reports.push({...sample,status:'expected_refusal'});}
 else reports.push({...sample,status:'accepted',actual:arcConstruction(sample.definition)});
}catch(error){failures.push({id:sample.id,error:String(error)});}
const sourceFiles=['src/arc-construction.ts','src/circle.ts','src/analytic.ts','src/angles.ts','src/geometry.ts'].map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const report={passed:reports.length,failed:failures.length,failures,reports,sourceFiles};
writeFileSync('verification/coordinator/m34-arc-precision.json',JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:reports.length,failed:failures.length,failures},null,2));process.exitCode=failures.length?1:0;
