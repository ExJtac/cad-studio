import {_electron as electron} from 'playwright';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {resolve} from 'node:path';
const app=await electron.launch({executablePath:resolve(process.env.CAD_DESKTOP_PATH||'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio'),timeout:15000});
try {
 const p=await app.firstWindow();await p.getByTestId('tool-line').click();
 async function point(s){await p.locator('#coordinate-input').fill(s);await p.locator('#coordinate-input').press('Enter');}
 await point('10,20');await point('@-5<90');await point('@5,0');await point('u');
 await p.locator('#coordinate-input').press('Escape');
 const target=resolve('verification/m4-desktop-save.cadstudio');await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();let d=JSON.parse(await readFile(target,'utf8'));
 assert.equal(d.entities.length,1);assert.deepEqual(d.entities[0].start,{x:10,y:20});assert.deepEqual(d.entities[0].end,{x:10,y:15});
 await p.locator('#new-native').click();await p.locator('#file-input').setInputFiles(target);await p.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();assert.deepEqual(JSON.parse(await readFile(target,'utf8')),d);
 console.log('PASS packaged macOS continuous line, signed polar, sequence undo, real IPC filesystem save/reopen; OS dialog stubbed');
} finally {await app.close();}
