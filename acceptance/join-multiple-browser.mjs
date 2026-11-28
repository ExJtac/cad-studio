import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';
const browser=await launchBrowser();try{
 const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 async function cmd(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 for(const s of ['line 0,0 10,0','line 10,0 10,10','line 10,10 0,10','line 0,10 0,0','line 20,0 30,0','line 30,0 30,10','line 30,10 20,10','line 20,10 20,0'])await cmd(s);
 await p.locator('#fit').click();const b=await p.locator('#drawing').boundingBox();await p.mouse.move(b.x+4,b.y+4);await p.mouse.down();await p.mouse.move(b.x+b.width-4,b.y+b.height-4,{steps:5});await p.mouse.up();assert.match(await p.locator('#properties').innerText(),/8 entities selected/);
 await p.getByTestId('tool-join').click();await p.getByTestId('join-multiple').click();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();let d=JSON.parse(await p.evaluate(()=>window.testSaved));assert.equal(d.entities.length,2);assert.ok(d.entities.every(e=>e.kind==='polyline'&&e.closed));assert.deepEqual(d.entities.map(e=>e.id),['entity-1','entity-5']);
 await p.locator('#undo').click();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();d=JSON.parse(await p.evaluate(()=>window.testSaved));assert.equal(d.entities.length,8);
 console.log('PASS source-less UI keeps separated rectangle loops as two identities and one-step undo');await ctx.close();
}finally{await browser.close();}
