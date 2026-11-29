import { writeFileSync } from 'node:fs';
import { History } from '../src/cad.ts';
import { tangentCircle } from '../src/tangent-circle.ts';
import { writeDxf } from '../src/dxf.ts';
import { plotPdf, plotSvg } from '../src/plot.ts';
const p = (x:number,y:number) => ({x,y});
const result = tangentCircle(
  {source:{kind:'line',start:p(-10,0),end:p(10,0)},pick:p(2,0)},
  {source:{kind:'line',start:p(0,-10),end:p(0,10)},pick:p(0,2)}, 2);
const h = new History(); h.execute({type:'add',entity:{...result.circle,id:'ttr',layerId:'0'}});
writeFileSync('verification/m31-tangent.svg',plotSvg(h.document,1));
writeFileSync('verification/m31-tangent.pdf',await plotPdf(h.document,1));
writeFileSync('verification/m31-tangent.dxf',writeDxf(h.document).source);
writeFileSync('verification/m31-tangent-samples.json',JSON.stringify({first:p(100,120),middle:p(120,100),last:p(140,120),fakeChord:p(120,120)}));
