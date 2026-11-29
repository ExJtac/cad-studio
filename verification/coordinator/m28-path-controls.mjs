import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {joggedRadiusDimensionFromLocal,dimensionLayout} from '../../src/dimensions.ts';
import {radialSourceFrame} from '../../src/radial-source.ts';
import {angleComponents} from '../../src/angles.ts';
import {reflectionFrame} from '../../src/reflection.ts';
import {transformPrimitive} from '../../src/transform.ts';

const p=(x,y)=>({x,y});
let rotated=0,reflected=0;const failures=[];
function compare(before,after,project,factor) {
  assert.ok(Math.abs(after.measurement/(before.measurement*factor)-1)<1e-9,'true radius');
  assert.equal(after.dimensionLine.kind,'path');
  const left=[before.dimensionLine.points,...before.dimensionLine.branches];
  const right=[after.dimensionLine.points,...after.dimensionLine.branches];
  assert.equal(right.length,left.length,'path branch topology');
  for(let i=0;i<left.length;i++) {
    assert.equal(right[i].length,left[i].length,'path vertex topology');
    for(let j=0;j<left[i].length;j++) {
      const expected=project(left[i][j]),actual=right[i][j];
      assert.ok(Math.hypot(expected.x-actual.x,expected.y-actual.y)<1e-7,'physical path station');
    }
  }
}
for(const offset of [0,1e6]) {
 const sources=[{kind:'circle',center:p(offset,-offset),radius:10},
 {kind:'arc',center:p(offset,-offset),radius:10,startAngle:30,signedSweepAngle:120},
 ...[-.5,.5].map(bulge=>({kind:'polyline-arc',start:p(offset,-offset),end:p(offset+10,-offset),bulge}))];
 for(const source of sources) for(const jogAngle of [5,45,90]) {
  const {radius:r}=radialSourceFrame(source);
  const trackOffset=jogAngle===5 ? .01*r : .2*r;
  const cases=[{o:p(.2*r,0),j:p(.6*r,0),distance:2*r},
    {o:p(.2*r,trackOffset),j:p(.6*r,-.1*r),distance:.2*r},
    {o:p(1.4*r,0),j:p(1.2*r,0),distance:2*r},
    {o:p(1.4*r,-trackOffset/2),j:p(1.2*r,.2*r),distance:.2*r}];
  for(const [caseIndex,c] of cases.entries()) {
   let item,before;
   try {item={...joggedRadiusDimensionFromLocal(source,0,c.distance,c.o,c.j,r/10,jogAngle),id:'root-probe',layerId:'0'};before=dimensionLayout(item);}
   catch(error) {failures.push({offset,source:source.kind,jogAngle,caseIndex,stage:'construct',error:String(error)});continue;}
   for(const heading of [17,33,123]) for(const factor of [.5,3]) {
    const a=angleComponents(heading),project=q=>p(100+factor*(q.x*a.x-q.y*a.y),-200+factor*(q.x*a.y+q.y*a.x));
    try {const next=transformPrimitive(item,project,factor,heading);compare(before,dimensionLayout(next),project,factor);assert.equal(next.localOverride.y,item.localOverride.y*factor);rotated++;}
    catch(error){failures.push({offset,source:source.kind,jogAngle,caseIndex,stage:'rotate',heading,factor,error:String(error)});}
   }
   for(const heading of [0,17,90]) {
    const axis=angleComponents(heading),frame=reflectionFrame(p(0,0),axis);
    try {const next=transformPrimitive(item,frame.project,1,0,-1,frame);compare(before,dimensionLayout(next),frame.project,1);assert.equal(next.localOverride.y,-item.localOverride.y);assert.equal(next.jogSide,-item.jogSide);reflected++;}
    catch(error){failures.push({offset,source:source.kind,jogAngle,caseIndex,stage:'reflect',heading,error:String(error)});}
   }
  }
 }
}
const sourceFiles=['src/dimensions.ts','src/radial-source.ts','src/transform.ts','src/angles.ts'];
console.log(JSON.stringify({passed:{rotated,reflected},failed:failures.length,failures,sourceFiles:sourceFiles.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}))},null,2));
process.exitCode=failures.length?1:0;
