import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {rectangleConstruction} from '../../src/rectangle.ts';
import {History,parseDocument,serializeDocument} from '../../src/cad.ts';
const p=(x,y)=>({x,y}),dimensions=(length,width)=>({kind:'dimensions',length,width});
const fillet=radius=>({corner:{kind:'fillet',radius}}),chamfer=(dx,dy)=>({corner:{kind:'chamfer',dx,dy}});
const area=(area,size,knownSide='length')=>({kind:'area',area,size,knownSide});
const cases=[
 ['area-unequal-chamfer',p(0,0),area(1,1e-300),chamfer(1e-301,1e299),true,1],
 ['gross-area-overflow-fillet',p(0,0),area(1.65e308,1.45e154),fillet(7e153),true,1.65e308],
 ['finite-target-realized-area-overflow',p(0,0),area(Number.MAX_VALUE,3e155),{},true,undefined],
 ['huge-aspect',p(0,0),dimensions(1e300,1e-300),{},true,1],
 ['huge-area-unreported',p(0,0),dimensions(1e300,1e300),{},true,undefined],
 ['tiny-area-unreported',p(0,0),dimensions(1e-300,1e-300),{},true,undefined],
 ['area-huge-known',p(0,0),area(1,1e300),{},true,1],
 ['area-tiny-known',p(0,0),area(1,1e-300),{},true,1],
 ['area-missing-side-overflow',p(0,0),area(1e300,1e-300),{},false],
 ['area-missing-side-underflow',p(0,0),area(1e-300,1e300),{},false],
 ['dimension-range-overflow',p(-1e308,0),{kind:'corners',opposite:p(1e308,10)},{},false],
 ['lost-small-corner',p(0,0),dimensions(1e16,10),fillet(1),false],
 ['representable-small-corner',p(0,0),dimensions(1e6,10),fillet(1),true,1e7-(4-Math.PI)],
 ['lost-small-chamfer',p(0,0),dimensions(1e16,10),chamfer(1,2),false],
 ['representable-small-chamfer',p(0,0),dimensions(1e6,10),chamfer(1,2),true,1e7-4],
 ['exact-huge-aspect-diamond',p(0,0),dimensions(2e300,2e-300),chamfer(1e300,1e-300),true,2],
 ['area-below-exact-diamond-fit',p(0,0),area(2,2e300),chamfer(1e300,1e-300),false],
];
const reports=[],failures=[];
for(const [id,start,definition,options,admit,expectedArea] of cases){
 try{
  if(!admit){assert.throws(()=>rectangleConstruction(start,definition,options));reports.push({id,status:'expected_refusal'});continue;}
  const result=rectangleConstruction(start,definition,options);
  if(expectedArea===undefined)assert.equal(result.area,undefined);else assert.ok(Math.abs(result.area/expectedArea-1)<2**-25,'area');
  const history=new History();history.execute({type:'add',entity:{...result.polyline,id:'rectangle',layerId:'0'}});
  const reopened=parseDocument(serializeDocument(history.document));
  assert.deepEqual(reopened.entities[0],history.document.entities[0]);
  reports.push({id,status:'accepted_and_native_reopened',result});
 }catch(error){failures.push({id,error:String(error)});}
}
const sourceFiles=['src/rectangle.ts','src/analytic.ts','src/angles.ts','src/polyline.ts','src/cad.ts'].map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}));
const report={passed:reports.length,failed:failures.length,failures,reports,sourceFiles};
writeFileSync('verification/coordinator/m33-rectangle-extremes.json',JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({passed:reports.length,failed:failures.length,failures},null,2));process.exitCode=failures.length?1:0;
