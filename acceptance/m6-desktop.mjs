import {_electron as electron} from 'playwright';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {resolve} from 'node:path';
const app=await electron.launch({executablePath:resolve(process.env.CAD_DESKTOP_PATH||'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio'),args:process.env.CAD_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[],timeout:20000});
try {
 const p=await app.firstWindow();p.setDefaultTimeout(5000);async function command(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 await command('line 0,0 10,0');await command('line 3,-2 3,2');await command('line 7,-2 7,2');await p.locator('#fit').click();
 const shapes=p.locator('[data-kind="line"] .geometry');const box=await p.locator('#drawing').boundingBox();
 async function pos(i,t){const pts=(await shapes.nth(i).getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));return [box.x+pts[0][0]+(pts[1][0]-pts[0][0])*t,box.y+pts[0][1]+(pts[1][1]-pts[0][1])*t];}
 await p.mouse.click(...await pos(1,.25));await p.keyboard.down('Shift');await p.mouse.click(...await pos(2,.25));await p.keyboard.up('Shift');await p.getByTestId('tool-trim').click();await p.mouse.click(...await pos(0,.5));
 const target=resolve('verification/m6-desktop-save.cadstudio');await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();const d=JSON.parse(await readFile(target,'utf8'));assert.equal(d.entities.length,4);assert.deepEqual(d.entities[0].end,{x:3,y:0});assert.ok(d.entities.some(e=>e.kind==='line'&&e.start.x===7&&e.end.x===10));
 await p.locator('#new-native').click();await p.locator('#file-input').setInputFiles(target);await p.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();assert.deepEqual(JSON.parse(await readFile(target,'utf8')),d);
 console.log('PASS packaged desktop actual boundary/target trim, identity, real IPC save/reopen; OS dialog stubbed');
} finally {await app.close();}
