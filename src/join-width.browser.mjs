import {launchBrowser} from '../acceptance/browser-launch.mjs';
import assert from 'node:assert/strict';
const browser=await launchBrowser();
try{
 const context=await browser.newContext(),errors=[];context.on('page',page=>page.on('pageerror',e=>errors.push(String(e))));
 await context.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async value=>{window.testSaved=value;},close:async()=>{},abort:async()=>{}})});});
 const page=await context.newPage();page.setDefaultTimeout(8000);await page.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5179/');
 const v=(x,y,start,end,bulge=0)=>({point:{x,y},bulge,...(start===undefined?{}:{width:{start,end}})});
 const seed={format:'cad-studio',version:17,mirrorText:false,name:'Width join',units:'mm',activeLayerId:'0',layers:[{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:false}],blocks:[],entities:[{id:'reference',layerId:'0',kind:'line',start:{x:0,y:-10},end:{x:10,y:-10}},{id:'seed',layerId:'0',kind:'polyline',closed:false,vertices:[v(0,0,2,6),v(10,0,7,9,.25)]},{id:'reverse',layerId:'0',kind:'polyline',closed:false,vertices:[v(20,0,8,4),v(10,0,11,13,.5)]}]};
 await page.locator('#file-input').setInputFiles({name:'join.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(seed))});await page.getByText('Opened "Width join".',{exact:true}).waitFor();await page.locator('#fit').click();await page.getByTestId('tool-select').click();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const ends=await page.getByTestId('entity-reference').locator('.geometry').evaluate(e=>{const a=e.points.getItem(0),b=e.points.getItem(1),m=e.getScreenCTM();return[new DOMPoint(a.x,a.y).matrixTransform(m),new DOMPoint(b.x,b.y).matrixTransform(m)];});
 const scale=(ends[1].x-ends[0].x)/10,at=(x,y)=>({x:ends[0].x+x*scale,y:ends[0].y-(y+10)*scale});
 const candidate=at(16,1),source=at(5,1);assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-entity-id]')?.getAttribute('data-entity-id'),candidate),'reverse');await page.mouse.click(candidate.x,candidate.y);
 await page.getByTestId('tool-join').click();await page.mouse.click(source.x,source.y);const status=await page.locator('#status').innerText();assert.match(status,/joined/i);assert.match(status,/dormant.*width/i);
 await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();const doc=JSON.parse(await page.evaluate(()=>window.testSaved)),out=doc.entities.find(e=>e.id==='seed');
 assert.equal(doc.entities.some(e=>e.id==='reverse'),false);assert.deepEqual(out.vertices[0].width,{start:2,end:6});assert.deepEqual(out.vertices[1].width,{start:4,end:8});assert.equal(out.vertices[2].width,undefined);
 await page.locator('#undo').click();await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();assert.deepEqual(JSON.parse(await page.evaluate(()=>window.testSaved)).entities,seed.entities);
 console.log('PASS actual filled source/candidate Join, reversed widths, dormant report and one Undo');
 await page.getByTestId('tool-select').click();const regionStart=at(-2,5),regionEnd=at(22,-5);await page.mouse.move(regionStart.x,regionStart.y);await page.mouse.down();await page.mouse.move(regionEnd.x,regionEnd.y,{steps:5});await page.mouse.up();
 await page.getByTestId('tool-join').click();await page.getByTestId('join-multiple').click();assert.match(await page.locator('#status').innerText(),/joined/i);assert.match(await page.locator('#status').innerText(),/dormant.*width/i);
 await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();const multiple=JSON.parse(await page.evaluate(()=>window.testSaved));const result=multiple.entities.find(e=>e.id==='seed');assert.deepEqual(result.vertices[1].width,{start:4,end:8});assert.ok(!multiple.entities.some(e=>e.id==='reverse'));
 console.log('PASS actual multiple Join preserves reversed width and reports dormant loss');assert.deepEqual(errors,[]);await context.close();
}finally{await browser.close();}
