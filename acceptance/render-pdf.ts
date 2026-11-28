import { writeFileSync } from 'node:fs';
import { History, createDocument } from '../src/cad.ts';
import { plotPdf } from '../src/plot.ts';
const h=new History(createDocument('Scale','mm'));
h.execute({type:'add',entity:{id:'l',layerId:'0',kind:'line',start:{x:0,y:0},end:{x:100,y:0}}});
for(const scale of [1,2]) writeFileSync(`verification/scale-${scale}.pdf`,await plotPdf(h.document,scale));
