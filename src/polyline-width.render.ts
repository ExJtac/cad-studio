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
for(const [name,points] of [['m41-overlap',[p(0,0),p(10,0),p(4,0)]],['m41-overlap-reverse',[p(4,0),p(10,0),p(0,0)]]] as const){
 const overlap=new History();overlap.execute({type:'add',entity:{id:name,layerId:'0',kind:'polyline',closed:false,vertices:points.map((point,index)=>({point,bulge:0,...(index<2?{width:{start:2,end:2}}:{})}))}});
 writeFileSync(join(dir,name+'.svg'),plotSvg(overlap.document,1));writeFileSync(join(dir,name+'.pdf'),await plotPdf(overlap.document,1));
 const extent=bounds(overlap.document.entities)!;const px=(x:number,y:number)=>p((x-extent.minX+10)*10,(extent.maxY-y+10)*10);
 writeFileSync(join(dir,name+'-samples.json'),JSON.stringify({inside:px(5,.5),endInside:px(6,.5),outside:px(5,2),endOutside:px(6,2)}));
}
