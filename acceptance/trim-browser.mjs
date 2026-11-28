import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';
const browser=await launchBrowser();
try {
 const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});
 const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 async function command(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 await command('line 0,0 10,0');await command('line 3,-2 3,2');await command('line 7,-2 7,2');await p.locator('#fit').click();
 const shapes=p.locator('[data-kind="line"] .geometry');
 async function segment(i){const pts=await shapes.nth(i).getAttribute('points');return pts.split(' ').map(v=>v.split(',').map(Number));}
 const box=await p.locator('#drawing').boundingBox();const target=await segment(0),a=await segment(1),b=await segment(2);
 const midpoint=(s,t)=>[box.x+s[0][0]+(s[1][0]-s[0][0])*t,box.y+s[0][1]+(s[1][1]-s[0][1])*t];
 let q=midpoint(a,.25);await p.mouse.click(...q);q=midpoint(b,.25);await p.keyboard.down('Shift');await p.mouse.click(...q);await p.keyboard.up('Shift');
 assert.match(await p.locator('#properties').innerText(),/2 entities selected/i);
 await p.getByTestId('tool-trim').click();q=midpoint(target,.5);await p.mouse.click(...q);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();let d=JSON.parse(await p.evaluate(()=>window.testSaved));
 assert.equal(d.entities.length,4);assert.deepEqual([d.entities[0].start,d.entities[0].end],[{x:0,y:0},{x:3,y:0}]);
 const split=d.entities.find(e=>e.kind==='line'&&e.start.x===7&&e.end.x===10);assert.ok(split);assert.notEqual(split.id,d.entities[0].id);
 await p.locator('#undo').click();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();d=JSON.parse(await p.evaluate(()=>window.testSaved));assert.equal(d.entities.length,3);assert.deepEqual(d.entities[0].end,{x:10,y:0});
 console.log('PASS actual boundary selection, target-stroke trim, split IDs and undo');await ctx.close();
 const c=await browser.newContext();await c.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});
 const page=await c.newPage();page.setDefaultTimeout(5000);await page.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 async function cmd(s){await page.locator('#command-input').fill(s);await page.locator('#command-input').press('Enter');}
 await cmd('line 0,0 4,0');await cmd('line 7,-2 7,2');await page.locator('#fit').click();
 const nodes=page.locator('[data-kind="line"] .geometry');const bounds=await page.locator('#drawing').boundingBox();
 async function pos(i,t){const pts=(await nodes.nth(i).getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));return [bounds.x+pts[0][0]+(pts[1][0]-pts[0][0])*t,bounds.y+pts[0][1]+(pts[1][1]-pts[0][1])*t];}
 await page.mouse.click(...await pos(1,.25));await page.getByTestId('tool-extend').click();await page.mouse.click(...await pos(0,.9));
 await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();const result=JSON.parse(await page.evaluate(()=>window.testSaved));assert.deepEqual(result.entities[0].end,{x:7,y:0});
 console.log('PASS actual boundary selection and target-stroke extend to nearest forward hit');await c.close();
} finally {await browser.close();}
