import {chromium} from 'playwright';import assert from 'node:assert/strict';
const executablePath=process.env.CAD_CHROME_PATH||(process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined);
const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
try {
 const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});
 const p=await ctx.newPage();await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 async function command(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 await command('text -1,12 2 0 "Length"');
 await command('dimension horizontal 0,0 3,4 7,8 2');
 await p.locator('#fit').click();await p.screenshot({path:'verification/m3-browser.png',fullPage:true});
 const points=await p.locator('[data-kind="dimension"] .geometry polyline').first().getAttribute('points');
 const [[x1,y1],[x2,y2]]=points.split(' ').map(v=>v.split(',').map(Number));const box=await p.locator('#drawing').boundingBox();
 await p.mouse.click(box.x+x1+(x2-x1)*0.2,box.y+y1+(y2-y1)*0.2);
 assert.match(await p.locator('#properties').innerText(),/dimension/i);
 assert.match(await p.locator('#properties').innerText(),/3 mm/);
 await command('move 1,2');await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();
 let d=JSON.parse(await p.evaluate(()=>window.testSaved));let e=d.entities.find(e=>e.kind==='dimension');
 assert.deepEqual(e.start,{x:1,y:2});assert.deepEqual(e.end,{x:4,y:6});assert.deepEqual(e.placement,{x:8,y:10});
 await p.locator('#undo').click();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();
 d=JSON.parse(await p.evaluate(()=>window.testSaved));e=d.entities.find(e=>e.kind==='dimension');assert.deepEqual(e.start,{x:0,y:0});
 console.log('PASS actual mouse dimension selection, measured 3 mm, numeric move and undo; screenshot captured');
 await ctx.close();
} finally {await browser.close();}
