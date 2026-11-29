import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,relative,isAbsolute,join} from 'node:path';
const output=process.env.CAD_VERIFICATION_OUTPUT_DIR;
if(!output || !isAbsolute(output) || !relative(process.cwd(),resolve(output)).startsWith('..')) throw new Error('Set CAD_VERIFICATION_OUTPUT_DIR to an existing temporary directory outside the checkout.');
import {polylineArcByDirection,polylineArcByRadius} from '../../src/polyline-draft.ts';
import {polylineArcPoint,canonicalPolylineArc} from '../../src/polyline.ts';
const prefix=process.argv.find(value=>value.startsWith('--report-prefix='))?.slice('--report-prefix='.length)??'m38-polyline';
const paths=['src/curve-projection.ts','src/polyline-draft.ts','src/polyline.ts','src/path-continuation.ts','src/analytic.ts','src/angles.ts','verification/coordinator/m38-boundary-fractions.json'];
const hashes=()=>paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const before=hashes(),checks=[];
const boundary=JSON.parse(readFileSync(paths.at(-1),'utf8')).cases;
const run=(id,fn)=>{try{checks.push({id,passed:true,result:fn()});}catch(error){checks.push({id,passed:false,error:String(error)});}};
const bits=new DataView(new ArrayBuffer(8));
function adjacent(value,up){bits.setFloat64(0,value);bits.setBigUint64(0,bits.getBigUint64(0)+(up===(value>0)?1n:-1n));return bits.getFloat64(0);}
for(const [tag,transform,reverse] of [['normal',p=>p,false],['reflection',p=>({x:-p.x,y:p.y}),false],['rotation',p=>({x:-p.y,y:p.x}),false],['reversal',p=>p,true]])for(const radius of [5,-5])for(const clockwise of [false,true])for(const neighbor of [-1,0,1])run(`diameter_${tag}_${radius}_${clockwise}_${neighbor}`,()=>{
 let start=transform({x:0,y:0}),end=transform({x:6,y:neighbor?adjacent(8,neighbor>0):8});if(reverse)[start,end]=[end,start];
 if(neighbor>0){assert.throws(()=>polylineArcByRadius(start,end,radius,clockwise),/diameter/);return {classification:'outside exact diameter'};}
 const arc=polylineArcByRadius(start,end,radius,clockwise);assert.deepEqual(arc.start,start);assert.deepEqual(arc.end,end);assert.equal(arc.bulge<0,clockwise);
 if(neighbor===0)assert.equal(Math.abs(arc.bulge),1);else assert.ok(radius>0?Math.abs(arc.bulge)<1:Math.abs(arc.bulge)>1);
 return {bulge:arc.bulge,classification:neighbor?'strict selected branch':'exact semicircle'};
});
for(const radius of [5,-5])for(const sign of [-1,1])run(`hidden-diameter-excess_${radius}_${sign}`,()=>{
 const start={x:0,y:0},end={x:10,y:sign*2**-30};assert.equal(Math.hypot(end.x,end.y),10);
 // Exact 10^2 + 2^-60 exceeds the diameter squared despite rounded hypot.
 assert.throws(()=>polylineArcByRadius(start,end,radius),/diameter/);
 const working={x:adjacent(10,false),y:end.y};const arc=polylineArcByRadius(start,working,radius);assert.ok(radius>0?arc.bulge<1:arc.bulge>1);
 return {refused:end,working,bulge:arc.bulge};
});
for(const radius of [5,-5])run(`adjacent-curved-diameter_${radius}`,()=>{
 const start={x:0,y:0};const inside=boundary.find(x=>x.id==='adjacent_inside'),outside=boundary.find(x=>x.id==='adjacent_outside');
 assert.equal(inside.sign,1);assert.equal(outside.sign,-1);const x=inside.end.x,lower=inside.end.y,upper=outside.end.y;assert.equal(x,outside.end.x);assert.equal(lower,adjacent(upper,false));
 // The exact Fraction signs for these original binary64 points are recorded
 // independently in m38-boundary-fractions.json.
 assert.throws(()=>polylineArcByRadius(start,{x,y:upper},radius),/diameter/);
 const arc=polylineArcByRadius(start,{x,y:lower},radius);assert.ok(radius>0?arc.bulge<1:arc.bulge>1);
 return {x,lower,upper,bulge:arc.bulge};
});
for(const clockwise of [false,true])run(`shallow-radius_${clockwise}`,()=>{
 const start={x:0,y:0},end={x:1,y:0},arc=polylineArcByRadius(start,end,2**39,clockwise);
 assert.equal(arc.bulge,(clockwise?-1:1)*2**-41);assert.deepEqual(polylineArcPoint(arc,.5),{x:.5,y:(clockwise?1:-1)*2**-42});
 assert.throws(()=>canonicalPolylineArc(arc),/preserve|precision/);
 assert.throws(()=>polylineArcByRadius({x:1e12,y:1e12},{x:1e12+1,y:1e12},2**39,clockwise),/precision|represented/);
 return {bulge:arc.bulge,midpoint:arc.midpoint,translated:'refused lost sagitta',canonical:'refused while native locus retained'};
});
for(const sign of [-1,1])run(`shallow-direction_${sign}`,()=>{
 const start={x:0,y:0},end={x:1,y:0};const arc=polylineArcByDirection(start,{x:1,y:sign*2**-40},end);
 assert.equal(arc.bulge,-sign*2**-41);assert.deepEqual(arc.midpoint,{x:.5,y:sign*2**-42});
 return {bulge:arc.bulge,midpoint:arc.midpoint};
});
run('invalid-finite-boundary',()=>{
 for(const invalid of [NaN,Infinity,-Infinity]){
  for(const input of [{x:invalid,y:0},{x:0,y:invalid}]){
   assert.throws(()=>polylineArcByDirection(input,{x:1,y:0},{x:1,y:1}));
   assert.throws(()=>polylineArcByDirection({x:0,y:0},input,{x:1,y:1}));
   assert.throws(()=>polylineArcByDirection({x:0,y:0},{x:1,y:0},input));
   assert.throws(()=>polylineArcByRadius(input,{x:1,y:1},2));
   assert.throws(()=>polylineArcByRadius({x:0,y:0},input,2));
  }
  assert.throws(()=>polylineArcByRadius({x:0,y:0},{x:1,y:1},invalid));
 }
 return {refusals:33};
});
const stable=JSON.stringify(before)===JSON.stringify(hashes());assert.ok(stable);
const report={method:'Adjacent binary64 exact-diameter classification with rounded-hypot counterexamples; original endpoints and strict native branches; shallow direct bulges with lost-sagitta refusal and finite boundary controls.',passed:checks.filter(x=>x.passed).length,failed:checks.filter(x=>!x.passed).length,checks,sourceStable:stable,sourceFiles:before};
writeFileSync(join(output,`${prefix}-precision.json`),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,failed:report.failed,failures:checks.filter(x=>!x.passed),sourceStable:stable},null,2));process.exitCode=report.failed?1:0;
