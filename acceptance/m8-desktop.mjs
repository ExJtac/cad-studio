import {_electron as electron} from 'playwright';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {resolve} from 'node:path';
const app=await electron.launch({executablePath:resolve(process.env.CAD_DESKTOP_PATH||'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio'),args:process.env.CAD_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[],timeout:20000});
try{
 const p=await app.firstWindow();p.setDefaultTimeout(5000);await p.locator('#command-input').fill('polyline 0,0 10,0');await p.locator('#command-input').press('Enter');await p.locator('#fit').click();
 const box=await p.locator('#drawing').boundingBox();await p.mouse.move(box.x+4,box.y+4);await p.mouse.down();await p.mouse.move(box.x+box.width-4,box.y+box.height-4,{steps:5});await p.mouse.up();
 await p.getByTestId('edit-vertices').fill('0,0 | 1\n10,0 | 0.75');await p.getByTestId('apply-geometry-edit').click();
 const target=resolve('verification/m8-desktop-save.cadstudio');await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();const d=JSON.parse(await readFile(target,'utf8'));assert.equal(d.version,4);assert.deepEqual(d.entities[0].vertices,[{point:{x:0,y:0},bulge:1},{point:{x:10,y:0},bulge:.75}]);
 await p.locator('#new-native').click();await p.locator('#file-input').setInputFiles(target);await p.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();assert.deepEqual(JSON.parse(await readFile(target,'utf8')),d);
 console.log('PASS packaged desktop bulge Properties, active and dormant values, real IPC save/reopen; OS dialog stubbed');
}finally{await app.close();}
