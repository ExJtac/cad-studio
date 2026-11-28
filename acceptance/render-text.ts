import {writeFileSync} from 'node:fs';
import {History} from '../src/cad.ts';
import {plotPdf,plotSvg} from '../src/plot.ts';
for(const rotation of [0,90]){
 const h=new History();h.execute({type:'add',entity:{kind:'text',id:'t',layerId:'0',position:{x:0,y:0},text:'H',height:10,rotation,fontId:'noto-sans-regular-5.3.0'}});
 writeFileSync(`verification/text-${rotation}.pdf`,await plotPdf(h.document,1));
 writeFileSync(`verification/text-${rotation}.svg`,plotSvg(h.document,1));
}
