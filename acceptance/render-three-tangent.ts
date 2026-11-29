import { writeFileSync } from 'node:fs';
import { History } from '../src/cad.ts';
import { threeTangentCircle } from '../src/three-tangent-circle.ts';
import { writeDxf } from '../src/dxf.ts';
import { plotPdf, plotSvg } from '../src/plot.ts';
const p=(x:number,y:number)=>({x,y});
const result=threeTangentCircle(
 {source:{kind:'line',start:p(0,-10),end:p(0,10)},pick:p(0,1)},
 {source:{kind:'line',start:p(-10,0),end:p(10,0)},pick:p(1,0)},
 {source:{kind:'line',start:p(0,3),end:p(4,0)},pick:p(1.6,1.8)});
const h=new History();h.execute({type:'add',entity:{...result.circle,id:'ttt',layerId:'0'}});
writeFileSync('verification/m32-three-tangent.svg',plotSvg(h.document,1));
writeFileSync('verification/m32-three-tangent.pdf',await plotPdf(h.document,1));
writeFileSync('verification/m32-three-tangent.dxf',writeDxf(h.document).source);
writeFileSync('verification/m32-three-tangent-samples.json',JSON.stringify({first:p(100,110),middle:p(110,100),last:p(120,110),fakeChord:p(110,110)}));
