import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve,relative,isAbsolute,join} from 'node:path';
const output=process.env.CAD_VERIFICATION_OUTPUT_DIR;
if(!output || !isAbsolute(output) || !relative(process.cwd(),resolve(output)).startsWith('..')) throw new Error('Set CAD_VERIFICATION_OUTPUT_DIR to an existing temporary directory outside the checkout.');
import {polylineArcByRadiusAngle} from '../../src/polyline-draft.ts';
import {polylineArcPoint,canonicalPolylineArc} from '../../src/polyline.ts';
const suffix=process.argv.includes('--final')?'final':'initial';
const paths=['src/curve-projection.ts','src/polyline-draft.ts','src/polyline.ts','src/path-continuation.ts','src/arc-construction.ts','src/analytic.ts','src/angles.ts','src/cad.ts',join(output,'m40-radius-angle-oracles.json')];
const hashes=()=>paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const before=hashes(),corpus=JSON.parse(readFileSync(paths.at(-1),'utf8')),actuals=[],failures=[],counts={constructions:0,consumerPoints:0};
const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
for(const sample of corpus.cases){try{
 const input=sample.input,expected=sample.expected;
 const actual=polylineArcByRadiusAngle(input.start,input.radius,input.angle,input.directionPoint);
 assert.equal(actual.kind,'arc');assert.deepEqual(actual.start,input.start);
 assert.ok(distance(actual.end,expected.end)<=expected.chordLength*2**-26,'original-input derived endpoint');
 assert.ok(Math.abs(actual.bulge/expected.bulge-1)<2**-40,'independent bulge');
 assert.ok(Math.abs(Math.sign(actual.bulge)*actual.arc.sweepAngle-input.angle)<2e-7,'directed sweep');
 const points=[0,.25,.5,.75,1].map(t=>polylineArcPoint(actual,t));
 for(let i=0;i<points.length;i++){assert.ok(distance(points[i],expected.points[i])<input.radius*2**-24,`original radius/angle point ${i}`);counts.consumerPoints++;}
 actuals.push({id:sample.id,input,expected,actual,consumerPoints:points});counts.constructions++;
}catch(error){failures.push({id:sample.id,error:String(error)});}}
const precisionChecks=[];
const probe=(id,fn)=>{try{fn();precisionChecks.push({id,passed:true});}catch(error){precisionChecks.push({id,passed:false,error:String(error)});failures.push({id,error:String(error)});}};
const bits=new DataView(new ArrayBuffer(8));
const neighbor=(value,up)=>{bits.setFloat64(0,value);bits.setBigUint64(0,bits.getBigUint64(0)+(up?1n:-1n));return bits.getFloat64(0);};
for(const sign of [-1,1])for(const offset of [-1,0,1])probe(`semicircle_${sign}_${offset}`,()=>{
 const a=sign*(offset?neighbor(180,offset>0):180),arc=polylineArcByRadiusAngle({x:0,y:0},10,a,{x:3,y:4});
 assert.equal(Math.sign(arc.bulge),sign);assert.equal(Math.sign(Math.abs(arc.bulge)-1),offset);
 assert.ok(Math.abs(arc.end.x-12)<1e-12);assert.ok(Math.abs(arc.end.y-16)<1e-12);
});
for(const sign of [-1,1])for(const axis of ['x','y'])probe(`overflow_radius_${sign}_${axis}`,()=>{
 const direction={x:0,y:0};direction[axis]=1;
 const arc=polylineArcByRadiusAngle({x:0,y:0},1e308,sign*1e-306,direction);
 assert.ok(Math.abs(arc.end[axis]-1.7453292519943295)<1e-15);
 assert.equal(arc.end[axis==='x'?'y':'x'],0);assert.ok(Math.abs(arc.arc.radius/1e308-1)<1e-15);
 assert.throws(()=>canonicalPolylineArc(arc),/numeric range/);
});
for(const scale of [2**-200,1,2**200])for(const sign of [-1,1])probe(`small_component_${scale}_${sign}`,()=>{
 const arc=polylineArcByRadiusAngle({x:0,y:0},10*scale,sign*180,{x:2*scale,y:1e8*scale});
 assert.ok(Math.abs(arc.end.x/(4e-7*scale)-1)<1e-14);assert.ok(Math.abs(arc.end.y/(20*scale)-1)<1e-14);
});
for(const sign of [-1,1])probe(`translated_component_refusal_${sign}`,()=>{
 assert.throws(()=>polylineArcByRadiusAngle({x:1e16,y:0},10,sign*180,{x:1e16+2,y:1e8}),/precision/);
});
probe('normalization_underflow_retains_component',()=>{
 const arc=polylineArcByRadiusAngle({x:0,y:0},1e100,180,{x:1e-300,y:1e100});
 assert.ok(Math.abs(arc.end.x/2e-300-1)<1e-14);assert.equal(arc.end.y,2e100);
});
for(const angle of [0,360,-360,NaN,Infinity,-Infinity])probe(`invalid_angle_${angle}`,()=>assert.throws(()=>polylineArcByRadiusAngle({x:0,y:0},10,angle,{x:1,y:0})));
for(const radius of [0,-1,NaN,Infinity,-Infinity])probe(`invalid_radius_${radius}`,()=>assert.throws(()=>polylineArcByRadiusAngle({x:0,y:0},radius,90,{x:1,y:0})));
probe('coincident_direction',()=>assert.throws(()=>polylineArcByRadiusAngle({x:3,y:4},10,90,{x:3,y:4}),/distinct/));
for(const value of [NaN,Infinity,-Infinity])for(const axis of ['x','y'])for(const role of ['start','direction'])probe(`nonfinite_${role}_${axis}_${value}`,()=>{
 const start={x:0,y:0},direction={x:1,y:0};(role==='start'?start:direction)[axis]=value;
 assert.throws(()=>polylineArcByRadiusAngle(start,10,90,direction));
});
const after=hashes(),stable=JSON.stringify(before)===JSON.stringify(after);if(!stable)failures.push({id:'source-stability',error:'source changed during controls'});
writeFileSync(join(output,`m40-radius-angle-actuals-${suffix}.log`),JSON.stringify(actuals));
const report={schemaVersion:1,method:'Independent original-input Fraction/Decimal120 derived endpoint, radius, signed bulge and finite locus expectations.',passed:counts,precisionChecks,precisionPassed:precisionChecks.filter(c=>c.passed).length,failed:failures.length,failures,sourceStable:stable,sourceFiles:before,sourceFilesAfter:after};
writeFileSync(join(output,`m40-radius-angle-controls-${suffix}.json`),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({...report,sourceFiles:undefined,sourceFilesAfter:undefined,precisionChecks:undefined,failures:failures.slice(0,30)},null,2));process.exitCode=failures.length?1:0;
