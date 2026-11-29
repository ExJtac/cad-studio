import {chromium} from '../acceptance/node_modules/playwright/index.mjs';
import {readFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const root=process.env.CAD_OUTPUT_DIR;if(!root)throw new Error('CAD_OUTPUT_DIR required');
const dir=resolve(root);const fixture=process.env.CAD_FIXTURE || 'm41-width';if(dir===process.cwd()||dir.startsWith(process.cwd()+'/'))throw new Error('External directory required');
const browser=await chromium.launch({headless:true,...(process.platform==='darwin'?{executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'}:{})});
try{
 const page=await browser.newPage({deviceScaleFactor:254/96});await page.goto(pathToFileURL(join(dir,`${fixture}.svg`)).href);
 const png=await page.locator('svg').screenshot(),samples=JSON.parse(readFileSync(join(dir,`${fixture}-samples.json`)));
 const result=await page.evaluate(async({png,samples})=>{const image=new Image();image.src='data:image/png;base64,'+png;await image.decode();const canvas=document.createElementNS('http://www.w3.org/1999/xhtml','canvas');canvas.width=image.width;canvas.height=image.height;const c=canvas.getContext('2d');c.drawImage(image,0,0);const pixels=c.getImageData(0,0,image.width,image.height).data;return Object.fromEntries(Object.entries(samples).map(([k,p])=>[k,pixels[(Math.round(p.y)*image.width+Math.round(p.x))*4]]));},{png:png.toString('base64'),samples});
 if(fixture==='m41-square'||fixture==='m41-square-cw'){assert.ok(result.strip<128&&result.joinInside<128,JSON.stringify(result));assert.ok(result.bevelVoid>230&&result.interior>230,JSON.stringify(result));}else{assert.ok(result.inside<128&&result.endInside<128,JSON.stringify(result));assert.ok(result.outside>230&&result.endOutside>230,JSON.stringify(result));}console.log('PASS SVG tapered width physical ink',result);
}finally{await browser.close();}
