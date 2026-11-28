import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';
const browser=await launchBrowser();try{
 const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 async function cmd(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 await cmd('line 2,0 0,0');await cmd('line 5,0 7,0');await cmd('line 0,2 7,2');await p.locator('#fit').click();
 async function point(i,t){const el=p.locator('[data-kind="line"] .geometry').nth(i);const pts=(await el.getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));const box=await p.locator('#drawing').boundingBox();return [box.x+pts[0][0]+(pts[1][0]-pts[0][0])*t,box.y+pts[0][1]+(pts[1][1]-pts[0][1])*t];}
 await p.mouse.click(...await point(1,.5));await p.keyboard.down('Shift');await p.mouse.click(...await point(2,.5));await p.keyboard.up('Shift');await p.getByTestId('tool-join').click();await p.waitForTimeout(150);await p.mouse.click(...await point(0,.5));
 const status=await p.locator('#status').innerText();assert.match(status,/Joined 1 object/i);assert.match(status,/skip|collinear/i);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();const d=JSON.parse(await p.evaluate(()=>window.testSaved));assert.equal(d.entities.length,2);assert.equal(d.entities[0].id,'entity-1');assert.deepEqual([d.entities[0].start,d.entities[0].end],[{x:7,y:0},{x:0,y:0}]);assert.equal(d.entities[1].id,'entity-3');
 await p.locator('#undo').click();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();assert.equal(JSON.parse(await p.evaluate(()=>window.testSaved)).entities.length,3);
 console.log('PASS actual candidate selection and source click join reversed gap, report skip and atomic undo');await ctx.close();
}finally{await browser.close();}
