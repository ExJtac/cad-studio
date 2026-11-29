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
  await command('spline cv 3 periodic 0,0 3,0 3,2 0,2 knots 0 1 3 4 6 weights 1 2 1 0.5');await page.getByText('Spline created.',{exact:true}).waitFor();
  let doc=await save();const original=doc.entities.find(e=>e.id==='entity-1');assert.equal(original.form,'periodic');assert.deepEqual(original.weights,[1,2,1,.5]);
  await command('splinedit entity-1 cv-nonperiodic');doc=await save();let shape=doc.entities[0];assert.equal(shape.form,'closed');assert.equal(shape.degree,3);assert.equal(shape.fit,undefined);assert.equal(shape.knots.filter(k=>k===0).length,4);
  await page.locator('#undo').click();doc=await save();assert.deepEqual(doc.entities[0],original);
  await page.locator('#fit').click();await page.getByTestId('tool-splinedit').click();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const q=await page.getByTestId('entity-entity-1').locator('.geometry').evaluate(e=>{const v=e.getPointAtLength(e.getTotalLength()/2);return new DOMPoint(v.x,v.y).matrixTransform(e.getScreenCTM());});
  assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-entity-id]')?.getAttribute('data-entity-id'),q),'entity-1');await page.mouse.click(q.x,q.y);
  await page.getByTestId('spline-edit-operation').selectOption('nonperiodic-control');await page.getByTestId('spline-edit-preview').click();await page.getByTestId('spline-edit-candidate').waitFor({state:'attached'});await page.getByTestId('spline-edit-apply').click();doc=await save();assert.equal(doc.entities[0].form,'closed');
  await page.locator('#undo').click();await page.getByTestId('tool-select').click();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const r=await page.getByTestId('entity-entity-1').locator('.geometry').evaluate(e=>{const v=e.getPointAtLength(e.getTotalLength()/2);return new DOMPoint(v.x,v.y).matrixTransform(e.getScreenCTM());});await page.mouse.click(r.x,r.y);
  await page.locator('#edit-spline-form').selectOption('open');await page.locator('#edit-spline-open-end').fill('2.5');
  const weights=await page.locator('#edit-spline-weights').inputValue();await page.locator('#edit-spline-weights').fill('1 2 1 1');await page.getByTestId('apply-geometry-edit').click();
  assert.match(await page.locator('#status').innerText(),/separately/i);doc=await save();assert.deepEqual(doc.entities[0],original);
  await page.locator('#edit-spline-form').selectOption('open');await page.locator('#edit-spline-open-end').fill('2.5');await page.locator('#edit-spline-weights').fill(weights);await page.getByTestId('apply-geometry-edit').click();doc=await save();shape=doc.entities[0];assert.equal(shape.form,'open');assert.equal(shape.degree,3);assert.equal(shape.knots.at(-1),2.5);assert.equal(shape.fit,undefined);
  await page.locator('#undo').click();doc=await save();assert.deepEqual(doc.entities[0],original);assert.deepEqual(errors,[]);
  console.log('PASS numeric clamp, pointer preview/apply and Properties exact Open/Undo');await context.close();
}finally{await browser.close();}
