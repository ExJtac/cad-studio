import {chromium} from '../acceptance/node_modules/playwright/index.mjs';
import {resolve,join} from 'node:path';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';
const dir=resolve(process.env.CAD_OUTPUT_DIR||'');if(!process.env.CAD_OUTPUT_DIR||dir===process.cwd()||dir.startsWith(process.cwd()+'/'))throw Error('External CAD_OUTPUT_DIR required');
const browser=await chromium.launch({headless:true,...(process.platform==='darwin'?{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}:{})});
try{
 const page=await browser.newPage({deviceScaleFactor:254/96});const images=[];
 for(const name of ['m53-periodic','m53-clamped']){await page.goto(pathToFileURL(join(dir,`${name}.svg`)).href);images.push((await page.locator('svg').screenshot()).toString('base64'));}
 const result=await page.evaluate(async images=>{
  const data=[];for(const base64 of images){const image=new Image();image.src='data:image/png;base64,'+base64;await image.decode();const c=document.createElementNS('http://www.w3.org/1999/xhtml','canvas');c.width=image.width;c.height=image.height;const context=c.getContext('2d');context.drawImage(image,0,0);data.push({width:image.width,height:image.height,pixels:context.getImageData(0,0,image.width,image.height).data});}
  if(data[0].width!==data[1].width||data[0].height!==data[1].height)return {sameSize:false};let changed=0,max=0,ink=0;for(let i=0;i<data[0].pixels.length;i+=4){if(data[0].pixels[i]<128)ink++;const diff=Math.abs(data[0].pixels[i]-data[1].pixels[i]);if(diff>0)changed++;max=Math.max(max,diff);}return {sameSize:true,changed,max,ink};
 },images);assert.equal(result.sameSize,true);assert.equal(result.changed,0,JSON.stringify(result));assert.ok(result.ink>100,JSON.stringify(result));console.log('PASS SVG periodic/clamped raster identity',result);
}finally{await browser.close();}
