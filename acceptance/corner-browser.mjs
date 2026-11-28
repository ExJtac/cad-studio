import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';
const browser=await launchBrowser();try{
 const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});
 const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 async function command(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 await command('line 0,0 10,0');await command('line 10,0 10,10');await p.locator('#fit').click();await p.getByTestId('tool-fillet').click();await p.getByTestId('fillet-radius').fill('2');await p.waitForTimeout(150);
 const nodes=p.locator('[data-kind="line"] .geometry');const box=await p.locator('#drawing').boundingBox();async function pos(i,t){const q=(await nodes.nth(i).getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));return [box.x+q[0][0]+(q[1][0]-q[0][0])*t,box.y+q[0][1]+(q[1][1]-q[0][1])*t];}
 await p.mouse.click(...await pos(0,.2));assert.equal(await p.locator('[data-corner-operand=first]').count(),1);await p.mouse.click(box.x+5,box.y+5);assert.equal(await p.locator('[data-corner-operand=first]').count(),1);await p.mouse.click(...await pos(1,.8));assert.equal(await p.locator('[data-corner-operand=first]').count(),0);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();const d=JSON.parse(await p.evaluate(()=>window.testSaved));
 assert.equal(d.entities.length,3);const arc=d.entities.find(e=>e.kind==='arc');assert.ok(arc);assert.deepEqual(arc.center,{x:8,y:2});assert.equal(arc.radius,2);assert.equal(arc.sweepAngle,90);
 console.log('PASS actual pointer fillet recovers after failed second pick and creates tangent arc');await ctx.close();
 const c=await browser.newContext();const page=await c.newPage();page.setDefaultTimeout(5000);await page.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 async function cmd(s){await page.locator('#command-input').fill(s);await page.locator('#command-input').press('Enter');}
 await cmd('line 0,0 10,0');await cmd('line 10,0 10,10');await page.locator('#fit').click();
 const shapes=page.locator('[data-kind="line"] .geometry');const canvas=await page.locator('#drawing').boundingBox();
 async function point(i,t){const q=(await shapes.nth(i).getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));return [canvas.x+q[0][0]+(q[1][0]-q[0][0])*t,canvas.y+q[0][1]+(q[1][1]-q[0][1])*t];}
 await page.mouse.click(...await point(0,.2));await page.getByTestId('tool-fillet').click();await page.waitForTimeout(150);await page.mouse.click(...await point(0,.2));assert.equal(await page.locator('[data-corner-operand=first]').count(),1);
 await cmd('delete');assert.equal(await page.locator('[data-corner-operand=first]').count(),0);assert.equal(await shapes.count(),1);
 await page.mouse.click(...await point(0,.8));assert.equal(await page.locator('[data-corner-operand=first]').count(),1);assert.equal(await page.locator('[data-kind="arc"]').count(),0);
 console.log('PASS successful unrelated delete clears pending operand and next pick starts fresh');await c.close();
 const c2=await browser.newContext();await c2.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});const q=await c2.newPage();q.setDefaultTimeout(5000);await q.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 async function run(s){await q.locator('#command-input').fill(s);await q.locator('#command-input').press('Enter');}
 await run('line 0,0 10,0');await run('line 10,0 10,10');await q.locator('#fit').click();await q.getByTestId('tool-chamfer').click();await q.getByTestId('chamfer-first-distance').fill('2');await q.getByTestId('chamfer-second-distance').fill('3');await q.waitForTimeout(150);
 const ls=q.locator('[data-kind="line"] .geometry');const canvas2=await q.locator('#drawing').boundingBox();async function xy(i,t){const a=(await ls.nth(i).getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));return [canvas2.x+a[0][0]+(a[1][0]-a[0][0])*t,canvas2.y+a[0][1]+(a[1][1]-a[0][1])*t];}
 await q.mouse.click(...await xy(0,.2));await q.mouse.click(...await xy(1,.8));await q.locator('#save-native').click();await q.getByText('Drawing saved.',{exact:true}).waitFor();const data=JSON.parse(await q.evaluate(()=>window.testSaved));
 assert.equal(data.entities.length,3);assert.deepEqual(data.entities[0].end,{x:8,y:0});assert.deepEqual(data.entities[1].start,{x:10,y:3});assert.deepEqual([data.entities[2].start,data.entities[2].end],[{x:8,y:0},{x:10,y:3}]);
 console.log('PASS actual pointer chamfer preserves ordered distances 2 and 3');await c2.close();
}finally{await browser.close();}
