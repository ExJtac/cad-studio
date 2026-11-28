import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const executablePath=process.env.CAD_CHROME_PATH || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined);
const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
try {
 const ctx=await browser.newContext();
 await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});
 const p=await ctx.newPage();await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 async function command(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 await command('line 0,0 100,0');
 const coords=await p.locator('#entities polyline.geometry').first().getAttribute('points');const [x,y]=coords.split(' ')[0].split(',').map(Number);const box=await p.locator('#drawing').boundingBox();
 await p.mouse.click(box.x+x+100,box.y+y);
 await command('copy 0,20');
 await command('rotate 0,0 90');
 await command('scale 0,0 2');
 await command('arc 0,0 10 350 30');
 await command('rectangle -2,-1 3,4');
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();
 const d=JSON.parse(await p.evaluate(()=>window.testSaved));
 assert.equal(d.version,2);assert.equal(d.entities.length,4);
 assert.deepEqual(d.entities[0].start,{x:0,y:0});assert.deepEqual(d.entities[0].end,{x:100,y:0});
 const c=d.entities[1];assert.notEqual(c.id,d.entities[0].id);assert.equal(c.kind,'line');
 assert.ok(Math.abs(c.start.x+40)<1e-9&&Math.abs(c.start.y)<1e-9&&Math.abs(c.end.x+40)<1e-9&&Math.abs(c.end.y-200)<1e-9);
 assert.deepEqual(Object.fromEntries(['kind','center','radius','startAngle','sweepAngle'].map(k=>[k,d.entities[2][k]])),{kind:'arc',center:{x:0,y:0},radius:10,startAngle:350,sweepAngle:40});
 assert.equal(d.entities[3].kind,'polyline');assert.equal(d.entities[3].closed,true);
 assert.deepEqual(d.entities[3].points,[{x:-2,y:-1},{x:3,y:-1},{x:3,y:4},{x:-2,y:4}]);
 console.log('PASS browser copy, rotate, scale selected copy, arc and rectangle numeric commands with v2 persisted geometry');
 await ctx.close();
} finally {await browser.close();}
