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
for(const [name,width] of [['m42-taper',{start:2,end:4}],['m42-center',{start:12,end:12}]] as const){
 const curve=new History();curve.execute({type:'add',entity:{id:name,layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(5,0),bulge:Math.SQRT2-1,width},{point:p(0,5),bulge:0}]}});
 writeFileSync(join(dir,name+'.svg'),plotSvg(curve.document,1));writeFileSync(join(dir,name+'.pdf'),await plotPdf(curve.document,1));
 const extent=bounds(curve.document.entities)!;const px=(x:number,y:number)=>p((x-extent.minX+10)*10,(extent.maxY-y+10)*10);const q=Math.SQRT1_2;
 const samples=name==='m42-taper'?{inside:px(5*q,5*q),endInside:px(6*q,6*q),outside:px(3*q,3*q),endOutside:px(7*q,7*q)}:{inside:px(.2,.2),endInside:px(-.35,-.35),outside:px(-2,-2),endOutside:px(-3,-3)};
 writeFileSync(join(dir,name+'-samples.json'),JSON.stringify(samples));
}
const major=new History();major.execute({type:'add',entity:{id:'major',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(5,0),bulge:1+Math.SQRT2,width:{start:8,end:12}},{point:p(0,-5),bulge:0}]}});
writeFileSync(join(dir,'m42-major.svg'),plotSvg(major.document,1));writeFileSync(join(dir,'m42-major.pdf'),await plotPdf(major.document,1));
const mb=bounds(major.document.entities)!;const mp=(x:number,y:number)=>p((x-mb.minX+10)*10,(mb.maxY-y+10)*10);
writeFileSync(join(dir,'m42-major-samples.json'),JSON.stringify({inside:mp(-.5,-.5),endInside:mp(-5*Math.SQRT1_2,5*Math.SQRT1_2),outside:mp(-10,-10),endOutside:mp(10,10)}));
const mixed=new History();mixed.execute({type:'add',entity:{id:'mixed',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(0,0),bulge:0,width:{start:2,end:2}},{point:p(10,0),bulge:Math.SQRT2-1,width:{start:2,end:2}},{point:p(15,5),bulge:0}]}});
writeFileSync(join(dir,'m42-mixed.svg'),plotSvg(mixed.document,1));writeFileSync(join(dir,'m42-mixed.pdf'),await plotPdf(mixed.document,1));
const xb=bounds(mixed.document.entities)!;const xp=(x:number,y:number)=>p((x-xb.minX+10)*10,(xb.maxY-y+10)*10);
writeFileSync(join(dir,'m42-mixed-samples.json'),JSON.stringify({inside:xp(9.5,.5),endInside:xp(10.5,.5),outside:xp(8,2),endOutside:xp(12,-2),join:xp(10,.5)}));
const broken=new History();broken.execute({type:'add',entity:{id:'break-taper',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(0,0),bulge:0,width:{start:2,end:6}},{point:p(10,0),bulge:0}]}});broken.breakEntity('break-taper',p(2,0),p(8,0),()=> 'break-taper-second');
writeFileSync(join(dir,'m43-break.svg'),plotSvg(broken.document,1));writeFileSync(join(dir,'m43-break.pdf'),await plotPdf(broken.document,1));
const rb=bounds(broken.document.entities)!;const rp=(x:number,y:number)=>p((x-rb.minX+10)*10,(rb.maxY-y+10)*10);
writeFileSync(join(dir,'m43-break-samples.json'),JSON.stringify({inside:rp(1,.8),endInside:rp(9,2.5),outside:rp(5,0),endOutside:rp(9,4)}));
const joined=new History();joined.execute([{type:'add',entity:{id:'seed',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(0,0),bulge:0,width:{start:2,end:6}},{point:p(10,0),bulge:0}]}},{type:'add',entity:{id:'reverse',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(20,0),bulge:-1,width:{start:8,end:4}},{point:p(10,0),bulge:0}]}}]);joined.joinEntities('seed',['reverse']);
writeFileSync(join(dir,'m44-join.svg'),plotSvg(joined.document,1));writeFileSync(join(dir,'m44-join.pdf'),await plotPdf(joined.document,1));
const jb=bounds(joined.document.entities)!;const jp=(x:number,y:number)=>p((x-jb.minX+10)*10,(jb.maxY-y+10)*10);
writeFileSync(join(dir,'m44-join-samples.json'),JSON.stringify({inside:jp(5,1),endInside:jp(15,-5),outside:jp(15,5),endOutside:jp(15,-10)}));
const trim=new History();trim.execute([{type:'add',entity:{id:'trim-taper',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(0,0),bulge:0,width:{start:2,end:6}},{point:p(10,0),bulge:0}]}},{type:'add',entity:{id:'cut-a',layerId:'0',kind:'line',start:p(2,-5),end:p(2,5)}},{type:'add',entity:{id:'cut-b',layerId:'0',kind:'line',start:p(8,-5),end:p(8,5)}}]);trim.execute({type:'trim',targetId:'trim-taper',boundaryIds:['cut-a','cut-b'],pick:p(5,0),splitId:'trim-second'});
const trimPlot=new History();for(const entity of trim.document.entities.filter(e=>e.kind==='polyline'))trimPlot.execute({type:'add',entity});
writeFileSync(join(dir,'m45-trim.svg'),plotSvg(trimPlot.document,1));writeFileSync(join(dir,'m45-trim.pdf'),await plotPdf(trimPlot.document,1));const tb=bounds(trimPlot.document.entities)!;const tp=(x:number,y:number)=>p((x-tb.minX+10)*10,(tb.maxY-y+10)*10);
writeFileSync(join(dir,'m45-trim-samples.json'),JSON.stringify({inside:tp(1,.8),endInside:tp(9,2.5),outside:tp(5,0),endOutside:tp(9,4)}));
const extended=new History();extended.execute([{type:'add',entity:{id:'extend-taper',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(0,0),bulge:0,width:{start:6,end:2}},{point:p(10,0),bulge:0}]}},{type:'add',entity:{id:'extend-boundary',layerId:'0',kind:'line',start:p(20,-5),end:p(20,5)}}]);extended.execute({type:'extend',targetId:'extend-taper',boundaryIds:['extend-boundary'],endpoint:'end'});
const extendPlot=new History();for(const entity of extended.document.entities.filter(e=>e.kind==='polyline'))extendPlot.execute({type:'add',entity});
writeFileSync(join(dir,'m46-extend.svg'),plotSvg(extendPlot.document,1));writeFileSync(join(dir,'m46-extend.pdf'),await plotPdf(extendPlot.document,1));const eb=bounds(extendPlot.document.entities)!;const ep=(x:number,y:number)=>p((x-eb.minX+10)*10,(eb.maxY-y+10)*10);
writeFileSync(join(dir,'m46-extend-samples.json'),JSON.stringify({inside:ep(10,1.25),endInside:ep(15,.5),outside:ep(10,1.8),endOutside:ep(15,1.2)}));
const off=new History();off.execute({type:'add',entity:{id:'offset-source',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(0,0),bulge:0},{point:p(10,0),bulge:Math.SQRT2-1},{point:p(15,5),bulge:0}]}});off.offsetEntity('offset-source',2,p(5,3),()=> 'offset-result',1);
const offPlot=new History();offPlot.execute({type:'add',entity:off.document.entities.find(e=>e.id==='offset-result')!});writeFileSync(join(dir,'m47-offset.svg'),plotSvg(offPlot.document,1));writeFileSync(join(dir,'m47-offset.pdf'),await plotPdf(offPlot.document,1));const ob=bounds(offPlot.document.entities)!;const op=(x:number,y:number)=>p((x-ob.minX+10)*10,(ob.maxY-y+10)*10);
writeFileSync(join(dir,'m47-offset-samples.json'),JSON.stringify({inside:op(5,2),endInside:op(10+3*Math.SQRT1_2,5-3*Math.SQRT1_2),outside:op(11.5,3.5),endOutside:op(12,6)}));

const through=new History();through.execute({type:'add',entity:{id:'through-source',layerId:'0',kind:'polyline',closed:false,vertices:[{point:p(0,0),bulge:0,width:{start:2,end:4}},{point:p(10,0),bulge:Math.SQRT2-1,width:{start:6,end:8}},{point:p(15,5),bulge:0}]}});through.offsetEntityRequest('through-source',{kind:'through',point:p(5,2)},()=> 'through-result',{gapMode:1,eraseSource:true});writeFileSync(join(dir,'m48-through.svg'),plotSvg(through.document,1));writeFileSync(join(dir,'m48-through.pdf'),await plotPdf(through.document,1));
const thb=bounds(through.document.entities)!;const thp=(x:number,y:number)=>p((x-thb.minX+10)*10,(thb.maxY-y+10)*10);
writeFileSync(join(dir,'m48-through-samples.json'),JSON.stringify({inside:thp(5,2),endInside:thp(10+3*Math.SQRT1_2,5-3*Math.SQRT1_2),outside:thp(5,8),endOutside:thp(19,8)}));
