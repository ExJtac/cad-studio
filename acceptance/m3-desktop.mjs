import {_electron as electron} from 'playwright';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {resolve} from 'node:path';
const executablePath=resolve(process.env.CAD_DESKTOP_PATH||'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio');
const app=await electron.launch({executablePath,timeout:15000});
try {
 const p=await app.firstWindow();async function command(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 await command('text 1.25,-2.5 10 90 "  Café Ω Я  "');
 await command('dimension aligned 0,0 3,4 0,8 2');
 await p.locator('#fit').click();
 const points=await p.locator('[data-kind="dimension"] .geometry polyline').first().getAttribute('points');const [[x1,y1],[x2,y2]]=points.split(' ').map(v=>v.split(',').map(Number));const box=await p.locator('#drawing').boundingBox();
 await p.mouse.click(box.x+x1+(x2-x1)*0.2,box.y+y1+(y2-y1)*0.2);assert.match(await p.locator('#properties').innerText(),/5 mm/);
 const target=resolve('verification/m3-desktop-save.cadstudio');await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();
 const d=JSON.parse(await readFile(target,'utf8'));assert.equal(d.version,4);assert.equal(d.entities[0].text,'  Café Ω Я  ');assert.deepEqual(d.entities[0].position,{x:1.25,y:-2.5});assert.equal(d.entities[1].kind,'dimension');assert.equal(d.entities[1].mode,'aligned');
 await p.locator('#new-native').click();await p.locator('#file-input').setInputFiles(target);await p.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();assert.deepEqual(JSON.parse(await readFile(target,'utf8')),d);
 console.log('PASS packaged macOS M3 Unicode text, actual mouse dimension select, real IPC save and reopen; OS save dialog stubbed');
} finally {await app.close();}
