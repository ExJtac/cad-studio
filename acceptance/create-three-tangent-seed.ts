import { writeFileSync } from 'node:fs';
import { History, serializeDocument } from '../src/cad.ts';
const p = (x:number,y:number) => ({x,y});
const h = new History();
h.execute([
  {type:'add',entity:{kind:'line',id:'horizontal',layerId:'0',start:p(-10,0),end:p(10,0)}},
  {type:'add',entity:{kind:'line',id:'vertical',layerId:'0',start:p(0,-10),end:p(0,10)}},
  {type:'add',entity:{kind:'line',id:'diagonal',layerId:'0',start:p(0,3),end:p(4,0)}},
]);
writeFileSync('verification/m32-browser-seed.cadstudio',serializeDocument(h.document));
