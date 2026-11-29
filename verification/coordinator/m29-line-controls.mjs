import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {History} from '../../src/cad.ts';
import {dimensionLayout} from '../../src/dimensions.ts';
import {LinearDimensionSeries} from '../../src/dimension-series.ts';
import {angleComponents} from '../../src/angles.ts';
import {reflectionFrame} from '../../src/reflection.ts';
import {transformPrimitive} from '../../src/transform.ts';
import {CAD_TEXT_FONT} from '../../src/typography.ts';
const p=(x,y)=>({x,y});
const failures=[];let rows=0,reflected=0;
const close=(a,b,tolerance=1e-7)=>assert.ok(Math.abs(a-b)<=tolerance,`${a} differs from ${b}`);
for(const offset of [0,1e6]) for(const heading of [0,17,33,45,90,123,135,179,197,217,270,315]) for(const sourceMode of ['linear','aligned']) for(const mode of ['continued','baseline']) {
 const u=angleComponents(heading),v=p(-u.y,u.x);
 const point=(x,y)=>p(offset+10*(x*u.x+y*v.x),-offset+10*(x*u.y+y*v.y));
 const shape={kind:'dimension',mode:sourceMode,id:'base',layerId:'0',start:point(0,0),end:point(3,sourceMode==='linear'?4:0),placement:point(0,8),textHeight:10,fontId:CAD_TEXT_FONT,...(sourceMode==='linear'?{angle:heading%180}:{})};
 const targets=[point(8,10),point(12,-2),point(16,4)];
 const originals=[];
 try {
  const h=new History();h.execute({type:'add',entity:shape});
  const session=new LinearDimensionSeries(h,mode,'base',mode==='baseline'?'first':'second');
  for(let i=0;i<targets.length;i++) {
   const made=session.add(targets[i],`row-${i}`,{properties:'inherit',spacing:30,side:'auto'});
   const layout=dimensionLayout(made);assert.equal(layout.dimensionLine.kind,'segment');
   close(layout.measurement,(mode==='baseline'?[80,120,160]:[50,40,40])[i],1e-6);
   for(const q of [layout.dimensionLine.start,layout.dimensionLine.end]) {
    const normal=(q.x-offset)*v.x+(q.y+offset)*v.y;
    close(normal,mode==='baseline'?110+30*i:80,1e-6);
   }
   originals.push(made);rows++;
  }
  for(const mirrorAngle of [0,27]) {
   const reflect=reflectionFrame(p(0,0),angleComponents(mirrorAngle));
   const base=transformPrimitive(shape,reflect.project,1,0,-1,reflect);
   const h2=new History();h2.execute({type:'add',entity:base});
   const mirrored=new LinearDimensionSeries(h2,mode,'base',mode==='baseline'?'first':'second');
   for(let i=0;i<targets.length;i++) {
    const made=mirrored.add(reflect.project(targets[i]),`row-${i}`,{properties:'inherit',spacing:30,side:'auto'});
    const before=dimensionLayout(originals[i]),after=dimensionLayout(made);
    close(after.measurement,before.measurement,1e-6);
    for(const key of ['start','end']) {
     const expected=reflect.project(before.dimensionLine[key]),actual=after.dimensionLine[key];
     close(actual.x,expected.x,1e-6);close(actual.y,expected.y,1e-6);
    }
    reflected++;
   }
  }
 } catch(error) {failures.push({offset,heading,sourceMode,mode,error:String(error)});}
}
const files=['src/dimensions.ts','src/dimension-series.ts','src/cad.ts'];
console.log(JSON.stringify({passed:{rows,reflected},failed:failures.length,failures,sourceFiles:files.map(path=>({path,sha256:createHash('sha256').update(readFileSync(path)).digest('hex')}))},null,2));
process.exitCode=failures.length?1:0;
