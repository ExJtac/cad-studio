import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { arcLengthDimensionFromSource, dimensionLayout } from '../../src/dimensions.ts';
import { curvedDimensionGeometry } from '../../src/radial-source.ts';
import { reflectionFrame } from '../../src/reflection.ts';
import { transformPrimitive } from '../../src/transform.ts';

const p = (x,y) => ({x,y});
const pointOn = (arc,t) => {
  const a=(arc.startAngle+t*arc.sweepAngle)*Math.PI/180;
  return p(arc.center.x+arc.radius*Math.cos(a),arc.center.y+arc.radius*Math.sin(a));
};
const nearPoint = (actual,expected) => assert.ok(Math.hypot(actual.x-expected.x,actual.y-expected.y)<2e-7);
let reflected=0,scaled=0,measurements=0;
for(const offset of [0,1e6]) {
  const sources=[...[-90,90].map(signedSweepAngle=>({kind:'arc',center:p(offset,-offset),radius:10,startAngle:350,signedSweepAngle})),
    ...[-2,-.5,.5,2].map(bulge=>({kind:'polyline-arc',start:p(offset,-offset),end:p(offset+10,-offset),bulge}))];
  for(const source of sources) for(const span of [{start:0,end:1},{start:.2,end:.8},{start:.6,end:.9}]) {
    const frame=curvedDimensionGeometry(source);
    const item={...arcLengthDimensionFromSource(source,p(frame.center.x+30,frame.center.y+40),1,span,'above'),id:'probe',layerId:'0'};
    const before=dimensionLayout(item);
    for(const heading of [0,17,90]) {
      const radians=heading*Math.PI/180,u=p(Math.cos(radians),Math.sin(radians));
      const reflection=reflectionFrame(p(0,0),u);
      const result=transformPrimitive(item,reflection.project,1,0,-1,reflection);
      const after=dimensionLayout(result);
      assert.ok(Math.abs(after.measurement/before.measurement-1)<1e-9);
      assert.deepEqual(result.span,item.span);
      for(const t of [0,.5,1]) {
        const q=pointOn(before.dimensionLine,t),dot=q.x*u.x+q.y*u.y;
        nearPoint(pointOn(after.dimensionLine,1-t),p(2*dot*u.x-q.x,2*dot*u.y-q.y));
      }
      reflected++;
    }
    for(const factor of [.5,3]) {
      const a=17*Math.PI/180,c=Math.cos(a),s=Math.sin(a);
      const project=q=>p(100+factor*(q.x*c-q.y*s),-200+factor*(q.x*s+q.y*c));
      const result=transformPrimitive(item,project,factor,17);
      const after=dimensionLayout(result);
      assert.ok(Math.abs(after.measurement/(before.measurement*factor)-1)<1e-9);
      assert.deepEqual(result.span,item.span);
      for(const t of [0,.5,1]) nearPoint(pointOn(after.dimensionLine,t),project(pointOn(before.dimensionLine,t)));
      scaled++;
    }
  }
}
for(const symbol of ['before','above','none']) for(const radius of [5,20]) {
  const source={kind:'arc',center:p(0,0),radius:10,startAngle:0,signedSweepAngle:90};
  for(const [span,expected] of [[{start:0,end:1},5*Math.PI],[{start:.25,end:.75},2.5*Math.PI]]) {
    const layout=dimensionLayout(arcLengthDimensionFromSource(source,p(radius,0),1,span,symbol));
    assert.ok(Math.abs(layout.measurement-expected)<1e-12);measurements++;
  }
}
const largeSource={kind:'arc',center:p(0,0),radius:5e307,startAngle:0,signedSweepAngle:300};
const large=dimensionLayout(arcLengthDimensionFromSource(largeSource,p(1e100,0),1e95,{start:.2,end:.3},'none'));
assert.ok(Number.isFinite(large.measurement));
assert.ok(Math.abs(large.measurement/(5e307*(Math.PI*300/180*(.3-.2)))-1)<1e-14);
const sourceFiles=['src/dimensions.ts','src/radial-source.ts','src/arc-cap-label.ts','src/ink-geometry.ts','src/transform.ts','src/curve-projection.ts'];
console.log(JSON.stringify({passed:{reflected,scaled,measurements,finiteSelectedLength:1},failed:0,
 sourceFiles:sourceFiles.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}))},null,2));
