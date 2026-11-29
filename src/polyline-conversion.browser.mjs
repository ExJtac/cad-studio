import {launchBrowser} from '../acceptance/browser-launch.mjs';
import assert from 'node:assert/strict';
const browser=await launchBrowser();
try {
  const context=await browser.newContext(),errors=[];
  context.on('page',page=>page.on('pageerror',error=>errors.push(String(error))));
  await context.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async value=>{window.testSaved=value;},close:async()=>{},abort:async()=>{}})});});
  const page=await context.newPage();page.setDefaultTimeout(8000);await page.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5179/');
  const command=async value=>{await page.locator('#command-input').fill(value);await page.locator('#command-input').press('Enter');};
  const save=async()=>{await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();return JSON.parse(await page.evaluate(()=>window.testSaved));};
  await command('spline cv 2 1,0 1,1 0,1 weights 1 0.7071067811865476 1');await page.getByText('Spline created.',{exact:true}).waitFor();await page.locator('#fit').click();
  await page.getByTestId('tool-convertpolyline').click();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const q=await page.getByTestId('entity-entity-1').locator('.geometry').evaluate(e=>{const p=e.getPointAtLength(e.getTotalLength()/2);return new DOMPoint(p.x,p.y).matrixTransform(e.getScreenCTM());});
  assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-entity-id]')?.getAttribute('data-entity-id'),q),'entity-1');await page.mouse.click(q.x,q.y);
  await page.getByTestId('convert-polyline-mode').selectOption('arc');await page.getByTestId('convert-polyline-tolerance').fill('.001');await page.getByTestId('convert-polyline-preview').click();await page.getByTestId('convert-polyline-candidate').first().waitFor({state:'attached'});
  await page.getByTestId('convert-polyline-apply').click();let doc=await save();assert.equal(doc.entities.length,2);assert.equal(doc.entities[0].kind,'spline');let converted=doc.entities.find(e=>e.kind==='polyline');assert.ok(converted.vertices.some(v=>v.bulge!==0));
  await page.locator('#undo').click();doc=await save();assert.equal(doc.entities.length,1);assert.equal(doc.entities[0].kind,'spline');
  await command('convertpolyline entity-1 line 10 replace tolerance 0.001');doc=await save();assert.equal(doc.entities.length,1);assert.equal(doc.entities[0].id,'entity-1');assert.equal(doc.entities[0].kind,'polyline');assert.ok(doc.entities[0].vertices.every(v=>v.bulge===0));
  await page.locator('#undo').click();doc=await save();assert.equal(doc.entities[0].kind,'spline');
  await page.getByTestId('tool-convertpolyline').click();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const path=page.getByTestId('entity-entity-1').locator('.geometry');const again=await path.evaluate(e=>{const p=e.getPointAtLength(e.getTotalLength()/2);return new DOMPoint(p.x,p.y).matrixTransform(e.getScreenCTM());});await page.mouse.click(again.x,again.y);
  await page.getByTestId('convert-polyline-precision').fill('100');await page.getByTestId('convert-polyline-preview').click();assert.match(await page.locator('#status').innerText(),/precision/i);doc=await save();assert.equal(doc.entities.length,1);assert.equal(doc.entities[0].kind,'spline');
  await page.getByTestId('convert-polyline-precision').fill('10');await page.getByTestId('convert-polyline-preview').click();await page.getByTestId('convert-polyline-candidate').first().waitFor({state:'attached'});await page.getByTestId('convert-polyline-mode').selectOption('arc');await page.getByTestId('convert-polyline-candidate').first().waitFor({state:'detached'});await page.getByTestId('convert-polyline-preview').click();await page.getByTestId('convert-polyline-candidate').first().waitFor({state:'attached'});await page.getByTestId('convert-polyline-cancel').click();doc=await save();assert.equal(doc.entities.length,1);assert.equal(doc.entities[0].kind,'spline');
  assert.deepEqual(errors,[]);console.log('PASS pointer preview/apply/cancel, invalid precision and numeric keep/replace Undo with saved geometry');await context.close();
}finally{await browser.close();}
