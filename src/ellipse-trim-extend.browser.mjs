import { launchBrowser } from '../acceptance/browser-launch.mjs';
import assert from 'node:assert/strict';

const browser = await launchBrowser();
try {
  const context = await browser.newContext();
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(String(error))));
  await context.addInitScript(() => { window.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async value => { window.testSaved = value; }, close: async () => {}, abort: async () => {} }) }); });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(process.env.CAD_BASE_URL || 'http://127.0.0.1:5179/');
  const p = (x,y) => ({x,y});
  const doc = {format:'cad-studio',version:19,mirrorText:false,name:'Ellipse trim',units:'mm',activeLayerId:'0',layers:[{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:false}],blocks:[],entities:[
    {id:'reference',layerId:'0',kind:'line',start:p(0,-10),end:p(10,-10)},
    {id:'target',layerId:'0',kind:'ellipse',center:p(0,0),majorAxis:p(40,0),ratio:.5,startParameter:0,sweepParameter:Math.PI/2},
    {id:'a',layerId:'0',kind:'line',start:p(20,0),end:p(20,30)},
    {id:'b',layerId:'0',kind:'line',start:p(20*Math.sqrt(3),0),end:p(20*Math.sqrt(3),30)},
  ]};
  await page.locator('#file-input').setInputFiles({name:'ellipse.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});
  await page.getByText('Opened "Ellipse trim".',{exact:true}).waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-select').click();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const ref = await page.getByTestId('entity-reference').locator('.geometry').evaluate(e => { const a=e.points.getItem(0), b=e.points.getItem(1), m=e.getScreenCTM(); return [new DOMPoint(a.x,a.y).matrixTransform(m),new DOMPoint(b.x,b.y).matrixTransform(m)]; });
  const scale = (ref[1].x-ref[0].x)/10;
  const at = (x,y) => ({x:ref[0].x+x*scale,y:ref[0].y-(y+10)*scale});
  async function clickEntity(id, point, shift=false) {
    assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-entity-id]')?.getAttribute('data-entity-id'),point),id);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.click(point.x,point.y);
    if (shift) await page.keyboard.up('Shift');
  }
  await clickEntity('a',at(20,27)); await clickEntity('b',at(20*Math.sqrt(3),27),true);
  await page.getByTestId('tool-trim').click();
  await clickEntity('target',at(40*Math.SQRT1_2,20*Math.SQRT1_2));
  await page.locator('#save-native').click(); await page.getByText('Drawing saved.',{exact:true}).waitFor();
  const out = JSON.parse(await page.evaluate(()=>window.testSaved));
  const ellipses = out.entities.filter(e=>e.kind==='ellipse');
  assert.equal(ellipses.length,2); assert.ok(ellipses.some(e=>e.id==='target'));
  assert.ok(Math.abs(ellipses[0].sweepParameter-Math.PI/6)<1e-7);
  assert.ok(Math.abs(ellipses[1].startParameter-Math.PI/3)<1e-7);
  await page.locator('#undo').click(); await page.locator('#save-native').click();
  assert.deepEqual(JSON.parse(await page.evaluate(()=>window.testSaved)).entities,doc.entities);
  console.log('PASS actual ellipse target pointer Trim and Undo');
  for (const ellipseTarget of [true,false]) {
    const view=await context.newPage(); view.setDefaultTimeout(8000); await view.goto(process.env.CAD_BASE_URL || 'http://127.0.0.1:5179/');
    const target=ellipseTarget ? {id:'target',layerId:'0',kind:'ellipse',center:p(0,0),majorAxis:p(40,0),ratio:.5,startParameter:0,sweepParameter:Math.PI/2} : {id:'target',layerId:'0',kind:'line',start:p(0,0),end:p(10,0)};
    const boundary=ellipseTarget ? {id:'boundary',layerId:'0',kind:'line',start:p(-20,-1),end:p(-20,30)} : {id:'boundary',layerId:'0',kind:'ellipse',center:p(20,0),majorAxis:p(4,0),ratio:.5,startParameter:0,sweepParameter:2*Math.PI};
    const input={...doc,name:'Ellipse extend',entities:[doc.entities[0],target,boundary]};
    await view.locator('#file-input').setInputFiles({name:'extend.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});
    await view.getByText('Opened "Ellipse extend".',{exact:true}).waitFor(); await view.locator('#fit').click(); await view.getByTestId('tool-select').click();
    await view.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const r=await view.getByTestId('entity-reference').locator('.geometry').evaluate(e=>{const a=e.points.getItem(0),b=e.points.getItem(1),m=e.getScreenCTM();return [new DOMPoint(a.x,a.y).matrixTransform(m),new DOMPoint(b.x,b.y).matrixTransform(m)];});
    const k=(r[1].x-r[0].x)/10,at=(x,y)=>({x:r[0].x+x*k,y:r[0].y-(y+10)*k});
    const hit=async(id,q)=>{assert.equal(await view.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-entity-id]')?.getAttribute('data-entity-id'),q),id);await view.mouse.click(q.x,q.y);};
    await hit('boundary',ellipseTarget?at(-20,26):at(20,2)); await view.getByTestId('tool-extend').click();
    await hit('target',ellipseTarget?at(40*Math.cos(1.4),20*Math.sin(1.4)):at(9,0));
    await view.locator('#save-native').click(); await view.getByText('Drawing saved.',{exact:true}).waitFor();
    const result=JSON.parse(await view.evaluate(()=>window.testSaved)).entities.find(e=>e.id==='target');
    if (ellipseTarget) { assert.equal(result.kind,'ellipse'); assert.ok(Math.abs(result.sweepParameter-2*Math.PI/3)<1e-8); }
    else { assert.equal(result.kind,'line'); assert.ok(Math.abs(result.end.x-16)<1e-8); }
    await view.locator('#undo').click(); await view.locator('#save-native').click();
    assert.deepEqual(JSON.parse(await view.evaluate(()=>window.testSaved)).entities,input.entities);
    console.log(`PASS actual ${ellipseTarget?'ellipse target':'ellipse boundary'} pointer Extend and Undo`); await view.close();
  }
  assert.deepEqual(errors,[]);
  await context.close();
} finally { await browser.close(); }
