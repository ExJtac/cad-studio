import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {rectangleConstruction} from '../../src/rectangle.ts';
const suffix=process.argv.includes('--final')?'final':'initial';
const inputPath='verification/coordinator/m33-rectangle-oracles.json';
const paths=['src/rectangle.ts','src/analytic.ts','src/angles.ts','src/polyline.ts','src/geometry.ts','src/cad.ts',inputPath];
const hashes=()=>paths.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const before=hashes(), cases=JSON.parse(readFileSync(inputPath,'utf8')).cases;
const actuals=[],failures=[],counts={constructions:0,vertices:0,arcs:0};
function construct(input){
 const definition=input.method==='dimensions'?{kind:'dimensions',length:input.length,width:input.width}:input.method==='area'?{kind:'area',area:input.area,knownSide:input.known,size:input.side}:{kind:'corners',opposite:input.opposite};
 const corner=input.corner.kind==='chamfer'?{kind:'chamfer',dx:input.corner.x,dy:input.corner.y}:input.corner;
 const options={rotation:input.rotation,corner};
 if(input.method!=='corners')options.quadrant=input.signs.map(s=>s>0?'+':'-').join('');
 return rectangleConstruction(input.first,definition,options);
}
for(const sample of cases){
 try{
  const result=construct(sample.input), actual=result.polyline, expected=sample.expected;
  assert.equal(actual.kind,'polyline');assert.equal(actual.closed,true);
  assert.equal(actual.vertices.length,expected.vertexCount,'compacted vertex count');
  assert.equal(actual.vertices.filter(v=>v.bulge!==0).length,expected.arcCount,'arc count');
  const tolerance=expected.localFeature*2**-25;
  const starts=actual.vertices.map((v,i)=>i).filter(i=>Math.hypot(actual.vertices[i].point.x-expected.vertices[0].point.x,actual.vertices[i].point.y-expected.vertices[0].point.y)<=tolerance);
  assert.ok(starts.length,'expected first corner contact');
  assert.ok(starts.some(offset=>expected.vertices.every((v,i)=>{
   const a=actual.vertices[(i+offset)%actual.vertices.length];
   return Math.hypot(a.point.x-v.point.x,a.point.y-v.point.y)<=tolerance && Math.abs(a.bulge-v.bulge)<=2**-48;
  })),'oriented cyclic outline and bulges');
  assert.ok(Math.abs(result.length/expected.length-1)<=2**-25,'length');
  assert.ok(Math.abs(result.width/expected.width-1)<=2**-25,'width');
  assert.ok(Math.abs(result.area/expected.area-1)<=2**-25,'reported actual area');
  actuals.push({id:sample.id,expected,input:sample.input,actual:result});
  counts.constructions++;counts.vertices+=actual.vertices.length;counts.arcs+=expected.arcCount;
 }catch(error){failures.push({id:sample.id,error:String(error)});}
}
const after=hashes(),stable=JSON.stringify(before)===JSON.stringify(after);
if(!stable) failures.push({id:'source-stability',error:'source files changed during run'});
writeFileSync(`verification/coordinator/m33-rectangle-actuals-${suffix}.log`,JSON.stringify(actuals));
const report={schemaVersion:1,method:'Independent nominal outline and analytic area controls; see oracle source. Actual coordinates undergo separate Decimal signed-area and segment review.',passed:counts,failed:failures.length,failures,sourceStable:stable,sourceFiles:before,sourceFilesAfter:after};
writeFileSync(`verification/coordinator/m33-rectangle-controls-${suffix}.json`,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({passed:counts,failed:failures.length,failures:failures.slice(0,24),sourceStable:stable},null,2));
process.exitCode=failures.length?1:0;
