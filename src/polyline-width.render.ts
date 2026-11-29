// @ts-ignore Node-only acceptance runner.
import {writeFileSync} from 'node:fs';
// @ts-ignore Node-only acceptance runner.
import {resolve, join} from 'node:path';
declare const process: {env:Record<string,string|undefined>;cwd():string};
import {History,bounds} from './cad.ts';
import {plotPdf,plotSvg} from './plot.ts';
const root=process.env.CAD_OUTPUT_DIR;if(!root) throw new Error('CAD_OUTPUT_DIR is required');
const dir=resolve(root);if(dir===process.cwd()||dir.startsWith(process.cwd()+'/')) throw new Error('External output directory required');
const p=(x:number,y:number)=>({x,y});
const h=new History();h.execute({type:'add',entity:{id:'taper',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(0,0),bulge:0,width:{start:2,end:6}},{point:p(10,0),bulge:0}]}});
const box=bounds(h.document.entities)!;const pixel=(x:number,y:number)=>p((x-box.minX+10)*10,(box.maxY-y+10)*10);
writeFileSync(join(dir,'m41-width.svg'),plotSvg(h.document,1));writeFileSync(join(dir,'m41-width.pdf'),await plotPdf(h.document,1));
writeFileSync(join(dir,'m41-width-samples.json'),JSON.stringify({inside:pixel(5,1.5),outside:pixel(5,2.5),endInside:pixel(9,2.5),endOutside:pixel(9,3.5)}));

const closed=new History();closed.execute({type:'add',entity:{id:'square',layerId:'0',kind:'polyline',closed:true,vertices:[{point:p(0,0),bulge:0,width:{start:2,end:2}},{point:p(10,0),bulge:0,width:{start:2,end:2}},{point:p(10,10),bulge:0,width:{start:2,end:2}},{point:p(0,10),bulge:0,width:{start:2,end:2}}]}});
writeFileSync(join(dir,'m41-square.svg'),plotSvg(closed.document,1));writeFileSync(join(dir,'m41-square.pdf'),await plotPdf(closed.document,1));
const b=bounds(closed.document.entities)!;const sample=(x:number,y:number)=>p((x-b.minX+10)*10,(b.maxY-y+10)*10);
writeFileSync(join(dir,'m41-square-samples.json'),JSON.stringify({strip:sample(5,.5),joinInside:sample(10.25,-.25),bevelVoid:sample(10.8,-.8),interior:sample(5,5)}));
const clockwise=new History();clockwise.execute({type:'add',entity:{id:'square-cw',layerId:'0',kind:'polyline',closed:true,vertices:[{point:p(0,0),bulge:0,width:{start:2,end:2}},{point:p(0,10),bulge:0,width:{start:2,end:2}},{point:p(10,10),bulge:0,width:{start:2,end:2}},{point:p(10,0),bulge:0,width:{start:2,end:2}}]}});
writeFileSync(join(dir,'m41-square-cw.svg'),plotSvg(clockwise.document,1));writeFileSync(join(dir,'m41-square-cw.pdf'),await plotPdf(clockwise.document,1));
writeFileSync(join(dir,'m41-square-cw-samples.json'),JSON.stringify({strip:sample(5,.5),joinInside:sample(10.25,-.25),bevelVoid:sample(10.8,-.8),interior:sample(5,5)}));
