import assert from 'node:assert/strict';import {readFileSync,writeFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {resolve,relative,isAbsolute,join} from 'node:path';
const output=process.env.CAD_VERIFICATION_OUTPUT_DIR;
if(!output || !isAbsolute(output) || !relative(process.cwd(),resolve(output)).startsWith('..')) throw new Error('Set CAD_VERIFICATION_OUTPUT_DIR to an existing temporary directory outside the checkout.');
import {polylineArcThroughPoints,polylineArcByTangent,polylineArcByAngle,PolylineDraft} from '../../src/polyline-draft.ts';
import {polylineArcFromBulge,polylineArcPoint,canonicalPolylineArc,polylineTerminalCardinalUncertainty} from '../../src/polyline.ts';
import {tangentLineFromSegment} from '../../src/path-continuation.ts';
const prefix=process.argv.find(value=>value.startsWith('--report-prefix='))?.slice('--report-prefix='.length)??'m37-polyline';
const paths=['src/curve-projection.ts','src/polyline-draft.ts','src/polyline.ts','src/path-continuation.ts','src/analytic.ts','src/angles.ts'];const hashes=()=>paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));const before=hashes(),checks=[];
const run=(id,fn)=>{try{checks.push({id,passed:true,result:fn()});}catch(error){checks.push({id,passed:false,error:String(error)});}};
const bits=new DataView(new ArrayBuffer(8));function adjacent(x,up){bits.setFloat64(0,x);bits.setBigUint64(0,bits.getBigUint64(0)+(up===(x>0)?1n:-1n));return bits.getFloat64(0);}
const b=.41421356237309503;
for(const [tag,transform,sign] of [['normal',(p)=>p,1],['reflection',(p)=>({x:-p.x,y:p.y}),-1],['rotation',(p)=>({x:-p.y,y:p.x}),1],['swap',(p)=>({x:p.y,y:p.x}),-1]])for(const reverse of [false,true])for(const neighbor of [-1,0,1])run(`rounding-cell_${tag}_${reverse}_${neighbor}`,()=>{
 let start=transform({x:10,y:0}),end=transform({x:15,y:5}),bulge=sign*b;
 start={x:start.x+100,y:start.y-200};end={x:end.x+100,y:end.y-200};if(reverse){[start,end]=[end,start];bulge=-bulge;}
 if(neighbor)bulge=adjacent(bulge,neighbor>0);
 const segment=polylineArcFromBulge(start,end,bulge),axis=polylineTerminalCardinalUncertainty(segment);
 if(neighbor){assert.equal(axis,undefined);assert.throws(()=>tangentLineFromSegment(segment,4),/precision/);return {bulge,classification:'literal component refusal'};}
 assert.ok(axis);const line=tangentLineFromSegment(segment,4);assert.equal(line.end[axis],line.start[axis]);assert.equal(Math.hypot(line.end.x-line.start.x,line.end.y-line.start.y),4);return {bulge,axis,line};
});
for(const sign of [-1,1])for(const mode of ['3p','tangent','angle'])run(`shallow_${sign}_${mode}`,()=>{
 const start={x:0,y:0},end={x:1,y:0},through={x:.5,y:-sign*2**-41};
 const segment=mode==='3p'?polylineArcThroughPoints(start,through,end):mode==='tangent'?polylineArcByTangent(start,end,{x:2n**80n-1n,y:-BigInt(sign)*2n**41n}):polylineArcByAngle(start,end,sign*4*Math.atan(2**-40)*180/Math.PI);
 assert.ok(Math.abs(segment.bulge/(sign*2**-40)-1)<2**-40);assert.deepEqual(polylineArcPoint(segment,.5),through);assert.throws(()=>canonicalPolylineArc(segment),/precision|preserve/);return {bulge:segment.bulge,midpoint:segment.midpoint,canonical:'refused, chord-relative curve retained'};
});
run('deliberate-near-cardinal',()=>{const d=new PolylineDraft({x:0,y:0});d.append({kind:'line',end:{x:10,y:0}});d.append({kind:'tangent',end:{x:15,y:5.000001}});d.append({kind:'length',length:4});assert.ok(d.endpoint.x<15-1e-7);return d.endpoint;});
run('two-arc-circle',()=>{const d=new PolylineDraft({x:0,y:0});d.append({kind:'angle',angle:180,end:{x:10,y:0}});const shape=d.finish('tangent');assert.equal(shape.vertices.length,2);assert.deepEqual(shape.vertices.map(x=>x.bulge),[1,1]);return shape;});
run('duplicate-first-curved-closure',()=>{const d=new PolylineDraft({x:0,y:0});d.append({kind:'angle',angle:180,end:{x:10,y:0}});d.append({kind:'angle',angle:180,end:{x:0,y:0}});const shape=d.finish('straight');assert.equal(shape.vertices.length,2);assert.deepEqual(shape.vertices.map(x=>x.bulge),[1,1]);return shape;});
const stable=JSON.stringify(before)===JSON.stringify(hashes());assert.ok(stable);const report={method:'Exact adjacent binary64 bulges bracket cardinal recovery; shallow chord-relative geometry remains available when canonical ARC conversion refuses; explicit curved closure controls.',passed:checks.filter(x=>x.passed).length,failed:checks.filter(x=>!x.passed).length,checks,sourceStable:stable,sourceFiles:before};writeFileSync(join(output,`${prefix}-precision.json`),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({passed:report.passed,failed:report.failed,failures:checks.filter(x=>!x.passed),sourceStable:stable},null,2));process.exitCode=report.failed?1:0;
