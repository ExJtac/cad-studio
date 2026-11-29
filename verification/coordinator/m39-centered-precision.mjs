import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,relative,isAbsolute,join} from 'node:path';
const output=process.env.CAD_VERIFICATION_OUTPUT_DIR;
if(!output || !isAbsolute(output) || !relative(process.cwd(),resolve(output)).startsWith('..')) throw new Error('Set CAD_VERIFICATION_OUTPUT_DIR to an existing temporary directory outside the checkout.');
import {polylineArcByCenterRay as byRay,polylineArcByCenterAngle as byAngle,polylineArcByCenterChord as byChord} from '../../src/polyline-draft.ts';
import {polylineArcPoint,canonicalPolylineArc} from '../../src/polyline.ts';
const paths=['src/curve-projection.ts','src/polyline-draft.ts','src/polyline.ts','src/path-continuation.ts','src/analytic.ts','src/angles.ts'];
const hashes=()=>paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const before=hashes(),checks=[];
const run=(id,fn)=>{try{checks.push({id,passed:true,result:fn()});}catch(error){checks.push({id,passed:false,error:String(error)});}};
const bits=new DataView(new ArrayBuffer(8));
function adjacent(value,up){bits.setFloat64(0,value);bits.setBigUint64(0,bits.getBigUint64(0)+(up===(value>0)?1n:-1n));return bits.getFloat64(0);}
const clean=x=>x===0?0:x;
const rotations=[p=>p,p=>({x:clean(-p.y),y:p.x}),p=>({x:clean(-p.x),y:clean(-p.y)}),p=>({x:p.y,y:clean(-p.x)})];
for(const [index,rotate] of rotations.entries())for(const clockwise of [false,true])for(const mode of ['ray','angle','chord'])run(`cancellation_${index}_${clockwise}_${mode}`,()=>{
 const start=rotate({x:0,y:0}),center=rotate({x:0,y:-(2**39)}),sign=clockwise?1:-1;
 const arc=mode==='ray'?byRay(start,center,rotate({x:sign,y:0}),clockwise):mode==='angle'?byAngle(start,center,-sign*180/Math.PI/2**39):byChord(start,center,1,clockwise);
 assert.deepEqual(arc.start,start);assert.deepEqual(arc.end,rotate({x:sign,y:-(2**-40)}));assert.deepEqual(arc.arc.center,center);assert.equal(arc.arc.radius,2**39);
 assert.deepEqual(polylineArcPoint(arc,.5),rotate({x:sign*.5,y:-(2**-42)}));assert.throws(()=>canonicalPolylineArc(arc),/preserve|precision/);
 return {end:arc.end,bulge:arc.bulge,center:arc.arc.center,midpoint:arc.midpoint,canonical:'refused, native curve retained'};
});
for(const mode of ['ray','angle','chord'])run(`lost-translated-span_${mode}`,()=>{
 const start={x:1e16,y:0},center={x:1e16,y:-(2**39)};
 assert.throws(()=>mode==='ray'?byRay(start,center,{x:1e16+2,y:2**39},true):mode==='angle'?byAngle(start,center,-180/Math.PI/2**39):byChord(start,center,1,true),/precision/);
 return {classification:'refused lost local chord; origin working controls retained'};
});
for(const scale of [2**-200,2**200])for(const [index,rotate] of rotations.entries())run(`diagonal_${scale}_${index}`,()=>{
 const start=rotate({x:scale,y:scale});const arc=byAngle(start,{x:0,y:0},45);
 assert.deepEqual(arc.end,rotate({x:0,y:2*Math.SQRT1_2*scale}));return {end:arc.end};
});
for(const sign of [-1,1])for(const clockwise of [false,true])for(const neighbor of [-1,0,1])run(`chord-diameter_${sign}_${clockwise}_${neighbor}`,()=>{
 const length=neighbor?adjacent(10,neighbor>0):10,start={x:3,y:4},center={x:0,y:0};
 if(neighbor>0){assert.throws(()=>byChord(start,center,sign*length,clockwise),/diameter/);return {classification:'outside exact diameter'};}
 const arc=byChord(start,center,sign*length,clockwise);assert.equal(arc.bulge<0,clockwise);
 if(neighbor===0){assert.equal(Math.abs(arc.bulge),1);assert.deepEqual(arc.end,{x:-3,y:-4});}else assert.ok(sign>0?Math.abs(arc.bulge)<1:Math.abs(arc.bulge)>1);
 return {bulge:arc.bulge,end:arc.end};
});
for(const sign of [-1,1])for(const clockwise of [false,true])run(`original-dyadic-radius_${sign}_${clockwise}`,()=>{
 const start={x:1,y:2**-30},center={x:0,y:0};assert.equal(Math.hypot(start.x,start.y),1);
 // Original radius² is exactly1+2^-60, so chord2 fits strictly.
 const arc=byChord(start,center,sign*2,clockwise);assert.ok(sign>0?Math.abs(arc.bulge)<1:Math.abs(arc.bulge)>1);assert.equal(arc.bulge<0,clockwise);
 assert.throws(()=>byChord(start,center,sign*adjacent(2,true),clockwise),/diameter/);return {bulge:arc.bulge,end:arc.end};
});
for(const sign of [-1,1])for(const neighbor of [-1,0,1])run(`angle-semicircle_${sign}_${neighbor}`,()=>{
 const angle=sign*(neighbor?adjacent(180,neighbor>0):180);const arc=byAngle({x:0,y:0},{x:0,y:-1},angle);
 assert.equal(Math.sign(arc.bulge),sign);assert.equal(Math.sign(Math.abs(arc.bulge)-1),neighbor);return {angle,bulge:arc.bulge,end:arc.end};
});
for(const clockwise of [false,true])run(`ray-same-and-opposite_${clockwise}`,()=>{
 const start={x:3,y:4},center={x:0,y:0};assert.throws(()=>byRay(start,center,{x:6,y:8},clockwise),/start ray/);
 const arc=byRay(start,center,{x:-6,y:-8},clockwise);assert.equal(arc.bulge,clockwise?-1:1);assert.deepEqual(arc.end,{x:-3,y:-4});
 return {bulge:arc.bulge,end:arc.end};
});
run('invalid-source-boundaries',()=>{
 for(const value of [NaN,Infinity,-Infinity])for(const point of [{x:value,y:0},{x:0,y:value}]){
  assert.throws(()=>byRay(point,{x:0,y:0},{x:0,y:1}));assert.throws(()=>byRay({x:1,y:0},point,{x:0,y:1}));assert.throws(()=>byRay({x:1,y:0},{x:0,y:0},point));
  assert.throws(()=>byAngle(point,{x:0,y:0},90));assert.throws(()=>byAngle({x:1,y:0},point,90));
  assert.throws(()=>byChord(point,{x:0,y:0},1));assert.throws(()=>byChord({x:1,y:0},point,1));
 }
 for(const value of [NaN,Infinity,-Infinity,0]){assert.throws(()=>byAngle({x:1,y:0},{x:0,y:0},value));assert.throws(()=>byChord({x:1,y:0},{x:0,y:0},value));}
 return {refusals:50};
});
const stable=JSON.stringify(before)===JSON.stringify(hashes());assert.ok(stable);
const report={method:'Original centered constraints survive cancellation and special-angle identities; exact source-radius diameter classification, signed branches and paired lost-span refusals.',passed:checks.filter(x=>x.passed).length,failed:checks.filter(x=>!x.passed).length,checks,sourceStable:stable,sourceFiles:before};
writeFileSync(join(output,'m39-centered-precision.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,failed:report.failed,failures:checks.filter(x=>!x.passed),sourceStable:stable},null,2));process.exitCode=report.failed?1:0;
