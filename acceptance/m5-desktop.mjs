import {_electron as electron} from 'playwright';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {resolve} from 'node:path';
const app=await electron.launch({executablePath:resolve(process.env.CAD_DESKTOP_PATH||'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio'),timeout:15000});
try {
 const p=await app.firstWindow();p.setDefaultTimeout(5000);await p.locator('#command-input').fill('line 1.234567890123,0 10,10');await p.locator('#command-input').press('Enter');await p.locator('#fit').click();
 const box=await p.locator('#drawing').boundingBox();await p.mouse.move(box.x+4,box.y+4);await p.mouse.down();await p.mouse.move(box.x+box.width-4,box.y+box.height-4,{steps:5});await p.mouse.up();
 assert.equal(await p.getByTestId('edit-start').inputValue(),'1.234567890123, 0');await p.getByTestId('edit-end').fill('20.123456789123,30');await p.getByTestId('apply-geometry-edit').click();
 const target=resolve('verification/m5-desktop-save.cadstudio');await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();const d=JSON.parse(await readFile(target,'utf8'));assert.deepEqual(d.entities[0].end,{x:20.123456789123,y:30});
 await p.locator('#new-native').click();await p.locator('#file-input').setInputFiles(target);await p.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();assert.deepEqual(JSON.parse(await readFile(target,'utf8')),d);
 console.log('PASS packaged macOS actual Window selection and precise Properties Apply; real IPC save/reopen, OS dialog stubbed');
} finally {await app.close();}
