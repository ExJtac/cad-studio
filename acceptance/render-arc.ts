import { writeFileSync } from 'node:fs';
import { History } from '../src/cad.ts';
import { plotPdf,plotSvg } from '../src/plot.ts';
for (const [name,startAngle,sweepAngle] of [['short',350,40],['major',30,320],['quadrant',0,90]] as const) {
 const h=new History();h.execute({type:'add',entity:{kind:'arc',id:'a',layerId:'0',center:{x:0,y:0},radius:10,startAngle,sweepAngle}});
 writeFileSync(`verification/arc-${name}.pdf`,await plotPdf(h.document,1));
 writeFileSync(`verification/arc-${name}.svg`,plotSvg(h.document,1));
}
