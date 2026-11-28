import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';
const browser=await launchBrowser();
try {
 async function page(){const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');return [ctx,p];}
 async function command(p,s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 async function coordinate(p,s){await p.locator('#coordinate-input').fill(s);await p.locator('#coordinate-input').press('Enter');}
 async function modes(p,names){const menu=p.getByTestId('object-snap-mode');if(!await menu.evaluate(e=>e.open)) await menu.locator('summary').click();await p.getByTestId('snap-modes-none').click();for(const name of names) await p.getByTestId(`snap-mode-${name}`).check();await menu.locator('summary').click();}
 async function save(p){await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();return JSON.parse(await p.evaluate(()=>window.testSaved));}
 {
  const [ctx,p]=await page();await p.getByTestId('tool-line').click();await coordinate(p,'0,0');await coordinate(p,'10,0');await coordinate(p,'@0,10');
  await p.locator('#drawing-name').fill('Changed');await p.locator('#drawing-name').press('Tab');
  await coordinate(p,'u');assert.match(await p.locator('body').innerText(),/outside this line sequence/i);
  let d=await save(p);assert.equal(d.name,'Changed');assert.equal(d.entities.length,2);
  await p.locator('#coordinate-input').press('Escape');d=await save(p);assert.equal(d.entities.length,2);
  await p.locator('#undo').click();d=await save(p);assert.equal(d.name,'Untitled drawing');assert.equal(d.entities.length,2);
  console.log('PASS Escape preserves completed segments; sequence undo protects unrelated history');await ctx.close();
 }
 for(const zoom of [0,3]) {
  const [ctx,p]=await page();await command(p,'line 0,0 10,0');await command(p,'arc 0,0 10 0 90');await command(p,'circle 30,0 3');await p.locator('#grid-snap').uncheck();await modes(p,['endpoint','midpoint']);
  for(let i=0;i<zoom;i++) await p.locator('#zoom-in').click();
  await p.getByTestId('tool-line').click();await p.waitForTimeout(150);
  const pts=await p.locator('[data-kind="line"] .geometry').first().getAttribute('points');const [[x0,y0],[x1]]=pts.split(' ').map(v=>v.split(',').map(Number));const scale=(x1-x0)/10;const box=await p.locator('#drawing').boundingBox();
  await p.mouse.move(box.x+x0+Math.sqrt(50)*scale+3,box.y+y0-Math.sqrt(50)*scale+4);
  await p.locator('[data-testid="snap-marker"][data-snap-mode="midpoint"]').waitFor();
  await p.mouse.click(box.x+x0+Math.sqrt(50)*scale+3,box.y+y0-Math.sqrt(50)*scale+4);
  await coordinate(p,'20,20');let d=await save(p);let e=d.entities.at(-1);assert.ok(Math.abs(e.start.x-Math.sqrt(50))<1e-9&&Math.abs(e.start.y-Math.sqrt(50))<1e-9);
  await p.mouse.move(box.x+x0+3,box.y+y0+3);
  await p.locator('[data-testid="snap-marker"][data-snap-mode="endpoint"]').waitFor();
  await modes(p,['midpoint']);
  await p.mouse.move(box.x+x0+10*scale+3,box.y+y0+3);
  assert.equal(await p.locator('[data-testid="snap-marker"]').count(),0);
  await modes(p,['endpoint']);
  await p.mouse.move(box.x+x0+5*scale+3,box.y+y0+3);
  assert.equal(await p.locator('[data-testid="snap-marker"]').count(),0);
  await modes(p,['endpoint','midpoint']);
  await p.mouse.move(box.x+x0+30*scale+3,box.y+y0+3);
  assert.equal(await p.locator('[data-testid="snap-marker"]').count(),0);
  await p.locator('#object-snap').uncheck();
  await p.mouse.move(box.x+x0+Math.sqrt(50)*scale+4,box.y+y0-Math.sqrt(50)*scale+3);
  assert.equal(await p.locator('[data-testid="snap-marker"]').count(),0);
  console.log(`PASS arc midpoint pointer snap and mode filter at zoom step ${zoom}`);await ctx.close();
 }
} finally {await browser.close();}
