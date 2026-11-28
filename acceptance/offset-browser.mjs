import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';
const browser=await launchBrowser();try{
 const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});
 const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 await p.locator('#command-input').fill('polyline 0,0 10,0 10,10');await p.locator('#command-input').press('Enter');await p.locator('#fit').click();for(let i=0;i<3;i++) await p.locator('#zoom-out').click();
 let poly=p.locator('[data-kind="polyline"] .geometry').first();let pts=(await poly.getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));let box=await p.locator('#drawing').boundingBox();
 await p.mouse.click(box.x+(pts[0][0]+pts[1][0])/2,box.y+pts[0][1]);await p.getByTestId('tool-offset').click();await p.getByTestId('offset-distance').fill('2');await p.waitForTimeout(150);
 poly=p.locator('[data-kind="polyline"] .geometry').first();pts=(await poly.getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));box=await p.locator('#drawing').boundingBox();let scale=(pts[1][0]-pts[0][0])/10;
 await p.mouse.click(box.x+pts[0][0]+5*scale,box.y+pts[0][1]-3*scale);console.log('first',await p.locator('#status').innerText());await p.mouse.click(box.x+pts[0][0]+5*scale,box.y+pts[0][1]+3*scale);console.log('second',await p.locator('#status').innerText());
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();const d=JSON.parse(await p.evaluate(()=>window.testSaved));
 assert.equal(d.entities.length,3);assert.deepEqual(d.entities[0].vertices.map(v=>v.point),[{x:0,y:0},{x:10,y:0},{x:10,y:10}]);
 assert.ok(d.entities.some(e=>JSON.stringify(e.vertices?.map(v=>v.point))===JSON.stringify([{x:0,y:2},{x:8,y:2},{x:8,y:10}])));assert.ok(d.entities.some(e=>JSON.stringify(e.vertices?.map(v=>v.point))===JSON.stringify([{x:0,y:-2},{x:12,y:-2},{x:12,y:10}])));
 assert.equal(new Set(d.entities.map(e=>e.id)).size,3);console.log('PASS pointer offset repeated left/right, source retained and unique IDs');await ctx.close();
}finally{await browser.close();}
