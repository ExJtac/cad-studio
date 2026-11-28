import {_electron as electron} from 'playwright';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {resolve} from 'node:path';
const app=await electron.launch({executablePath:resolve(process.env.CAD_DESKTOP_PATH||'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio'),args:process.env.CAD_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[],timeout:20000});
try{
 const p=await app.firstWindow();p.setDefaultTimeout(5000);async function cmd(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 await cmd('line 2,0 0,0');await cmd('line 5,0 7,0');await p.locator('#fit').click();
 async function point(i){const pts=(await p.locator('[data-kind="line"] .geometry').nth(i).getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));const b=await p.locator('#drawing').boundingBox();return [b.x+(pts[0][0]+pts[1][0])/2,b.y+(pts[0][1]+pts[1][1])/2];}
 await p.mouse.click(...await point(1));await p.getByTestId('tool-join').click();await p.waitForTimeout(150);await p.mouse.click(...await point(0));
 const target=resolve('verification/m13-desktop-save.cadstudio');await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();const d=JSON.parse(await readFile(target,'utf8'));assert.equal(d.entities.length,1);assert.equal(d.entities[0].id,'entity-1');assert.deepEqual([d.entities[0].start,d.entities[0].end],[{x:7,y:0},{x:0,y:0}]);
 await p.locator('#new-native').click();await p.locator('#file-input').setInputFiles(target);await p.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();assert.deepEqual(JSON.parse(await readFile(target,'utf8')),d);
 console.log('PASS packaged desktop actual candidate/source join and real IPC save/reopen; OS dialog stubbed');
}finally{await app.close();}
