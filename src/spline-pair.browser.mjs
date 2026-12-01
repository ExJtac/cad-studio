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
  const doc = {format:'cad-studio',version:19,mirrorText:false,name:'Spline trim',units:'mm',activeLayerId:'0',layers:[{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:false}],blocks:[],entities:[
    {id:'reference',layerId:'0',kind:'line',start:p(0,-10),end:p(10,-10)},
    {id:'target',layerId:'0',kind:'spline',form:'open',degree:2,controlPoints:[p(40,0),p(40,40),p(0,40)],knots:[0,0,0,1,1,1],weights:[1,Math.SQRT1_2,1]},
    {id:'a',layerId:'0',kind:'spline',form:'open',degree:1,controlPoints:[p(20,0),p(20,50)],knots:[0,0,1,1],weights:[1,1]},
    {id:'b',layerId:'0',kind:'spline',form:'open',degree:1,controlPoints:[p(20*Math.sqrt(3),0),p(20*Math.sqrt(3),50)],knots:[0,0,1,1],weights:[1,1]},
  ]};
  await page.locator('#file-input').setInputFiles({name:'ellipse.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});
  await page.getByText('Opened "Spline trim".',{exact:true}).waitFor();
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
  await clickEntity('a',at(20,45)); await clickEntity('b',at(20*Math.sqrt(3),45),true);
  await page.getByTestId('tool-trim').click();
  await clickEntity('target',at(40*Math.SQRT1_2,40*Math.SQRT1_2));
  await page.locator('#save-native').click(); await page.getByText('Drawing saved.',{exact:true}).waitFor();
  const out = JSON.parse(await page.evaluate(()=>window.testSaved));
  const ellipses = out.entities.filter(e=>e.kind==='spline' && e.id!=='a' && e.id!=='b');
  assert.equal(ellipses.length,2); assert.ok(ellipses.some(e=>e.id==='target'));
  assert.ok(ellipses.every(e=>e.degree===2));
  await page.locator('#undo').click(); await page.locator('#save-native').click();
  assert.deepEqual(JSON.parse(await page.evaluate(()=>window.testSaved)).entities,doc.entities);
  console.log('PASS actual spline-pair pointer Trim and Undo');
  for(const splineTarget of [true]) {
    const view=await context.newPage();view.setDefaultTimeout(8000);await view.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5179/');
    const spline={id:splineTarget?'target':'boundary',layerId:'0',kind:'spline',form:'open',degree:2,controlPoints:[p(40,0),p(40,40),p(0,40)],knots:[0,0,0,1,1,1],weights:[1,Math.SQRT1_2,1]};
    const target=splineTarget?spline:{id:'target',layerId:'0',kind:'line',start:p(-10,20),end:p(0,20)};
    const boundary=splineTarget?{id:'boundary',layerId:'0',kind:'spline',form:'open',degree:1,controlPoints:[p(-20,20),p(-20,50)],knots:[0,0,1,1],weights:[1,1]}:spline;
    const input={...doc,name:'Spline extend',entities:[doc.entities[0],target,boundary]};
    await view.locator('#file-input').setInputFiles({name:'extend.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(input))});
    await view.getByText('Opened "Spline extend".',{exact:true}).waitFor();await view.locator('#fit').click();await view.getByTestId('tool-select').click();await view.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const r=await view.getByTestId('entity-reference').locator('.geometry').evaluate(e=>{const a=e.points.getItem(0),b=e.points.getItem(1),m=e.getScreenCTM();return [new DOMPoint(a.x,a.y).matrixTransform(m),new DOMPoint(b.x,b.y).matrixTransform(m)];});
    const k=(r[1].x-r[0].x)/10,at=(x,y)=>({x:r[0].x+x*k,y:r[0].y-(y+10)*k});
    const hit=async(id,q)=>{assert.equal(await view.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-entity-id]')?.getAttribute('data-entity-id'),q),id);await view.mouse.click(q.x,q.y);};
    await hit('boundary',splineTarget?at(-20,45):at(40*Math.SQRT1_2,40*Math.SQRT1_2));await view.getByTestId('tool-extend').click();
    await hit('target',splineTarget?at(40*Math.cos(1.4),40*Math.sin(1.4)):at(-1,20));
    await view.locator('#save-native').click();await view.getByText('Drawing saved.',{exact:true}).waitFor();
    const result=JSON.parse(await view.evaluate(()=>window.testSaved)).entities.find(e=>e.id==='target');
    if(splineTarget){assert.equal(result.kind,'spline');const q=result.controlPoints.at(-1);assert.ok(Math.abs(q.x+20)<1e-7&&Math.abs(q.y-40)<1e-7);}else{assert.equal(result.kind,'line');assert.ok(Math.abs(result.end.x-20*Math.sqrt(3))<1e-7);}
    await view.locator('#undo').click();await view.locator('#save-native').click();assert.deepEqual(JSON.parse(await view.evaluate(()=>window.testSaved)).entities,input.entities);
    console.log(`PASS actual spline-pair ${splineTarget?'spline target':'spline boundary'} pointer Extend and Undo`);await view.close();
  }
  assert.deepEqual(errors,[]); await context.close();
} finally { await browser.close(); }
