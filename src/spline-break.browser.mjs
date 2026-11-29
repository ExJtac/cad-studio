import {launchBrowser} from '../acceptance/browser-launch.mjs';
import assert from 'node:assert/strict';
const browser=await launchBrowser();
try{
 const context=await browser.newContext(),errors=[];context.on('page',page=>page.on('pageerror',error=>errors.push(String(error))));
 await context.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async value=>{window.testSaved=value;},close:async()=>{},abort:async()=>{}})});});
 const page=await context.newPage();page.setDefaultTimeout(8000);await page.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5179/');
 await page.getByTestId('grid-snap').uncheck();await page.getByTestId('object-snap').uncheck();
 const command=async value=>{await page.locator('#command-input').fill(value);await page.locator('#command-input').press('Enter');};
 const save=async()=>{await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();return JSON.parse(await page.evaluate(()=>window.testSaved));};
 await command('spline cv 2 10,0 10,10 0,10 weights 1 0.7071067811865476 1');await page.getByText('Spline created.',{exact:true}).waitFor();await page.locator('#fit').click();
 await page.getByTestId('tool-break').click();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 const path=page.getByTestId('entity-entity-1').locator('.geometry');
 const point=async fraction=>path.evaluate((e,f)=>{const q=e.getPointAtLength(e.getTotalLength()*f);return new DOMPoint(q.x,q.y).matrixTransform(e.getScreenCTM());},fraction);
 const first=await point(.25);assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-entity-id]')?.getAttribute('data-entity-id'),first),'entity-1');await page.mouse.click(first.x,first.y);await page.getByTestId('break-first-marker').waitFor();
 const start=await point(0),end=await point(1);await page.mouse.click(end.x,start.y);assert.equal(await page.locator('#status').getAttribute('data-error'),'true');assert.equal(await page.getByTestId('break-first-marker').count(),1);
 await page.getByTestId('break-first').click();const replacement=await point(.35);await page.mouse.click(replacement.x,replacement.y);await page.getByTestId('break-first-marker').waitFor();
 const second=await point(.75);await page.mouse.click(second.x,second.y);assert.match(await page.locator('#status').innerText(),/2 pieces/i);
 let doc=await save();assert.equal(doc.entities.length,2);assert.ok(doc.entities.every(e=>e.kind==='spline'&&e.layerId==='0'));assert.equal(doc.entities[0].id,'entity-1');
 await page.locator('#undo').click();doc=await save();assert.equal(doc.entities.length,1);assert.equal(doc.entities[0].kind,'spline');
 await command('breakatpoint entity-1 7.0710678118654755,7.0710678118654755');assert.match(await page.locator('#status').innerText(),/2 pieces/i);doc=await save();assert.equal(doc.entities.length,2);
 await command('spline fit uniform 20,0 30,0');doc=await save();const fit=doc.entities.find(e=>e.kind==='spline'&&e.fit);assert.ok(fit);
 await command(`break ${fit.id} 23,0 27,0`);assert.match(await page.locator('#status').innerText(),/fit data/i);doc=await save();assert.equal(doc.entities.filter(e=>e.kind==='spline'&&e.fit).length,0);
 assert.deepEqual(errors,[]);console.log('PASS pointer spline Break override/retry/Undo, point split and fit-loss notice');await context.close();
}finally{await browser.close();}
