import {_electron as electron} from 'playwright';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {resolve} from 'node:path';
const app=await electron.launch({executablePath:resolve(process.env.CAD_DESKTOP_PATH||'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio'),args:process.env.CAD_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[],timeout:20000});
try{
 const p=await app.firstWindow();p.setDefaultTimeout(5000);async function command(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 await command('line 0,0 10,0');await command('line 10,0 10,10');await p.locator('#fit').click();await p.getByTestId('tool-fillet').click();await p.getByTestId('fillet-radius').fill('2');await p.waitForTimeout(150);
 const nodes=p.locator('[data-kind="line"] .geometry');const box=await p.locator('#drawing').boundingBox();async function pos(i,t){const q=(await nodes.nth(i).getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));return [box.x+q[0][0]+(q[1][0]-q[0][0])*t,box.y+q[0][1]+(q[1][1]-q[0][1])*t];}
 await p.mouse.click(...await pos(0,.2));await p.mouse.click(...await pos(1,.8));
 const target=resolve('verification/m9-desktop-save.cadstudio');await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();const d=JSON.parse(await readFile(target,'utf8'));const arc=d.entities.find(e=>e.kind==='arc');assert.ok(arc);assert.deepEqual(arc.center,{x:8,y:2});assert.equal(arc.radius,2);assert.equal(arc.sweepAngle,90);
 await p.locator('#new-native').click();await p.locator('#file-input').setInputFiles(target);await p.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();assert.deepEqual(JSON.parse(await readFile(target,'utf8')),d);
 console.log('PASS packaged desktop actual fillet and real IPC filesystem save/reopen; OS dialog stubbed');
}finally{await app.close();}
