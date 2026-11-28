import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const executablePath=resolve(process.env.CAD_DESKTOP_PATH || 'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio');
const app=await electron.launch({executablePath,timeout:15000});
try {
const p=await app.firstWindow();
await p.locator('#command-input').fill('line -10.5,2.25 20,32.75');
await p.locator('#command-input').press('Enter');
await p.getByText('Line created.',{exact:true}).waitFor();
const target=resolve('verification/desktop-save.cadstudio');
await app.evaluate(({dialog}, target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);
await p.locator('#save-native').click();
await p.getByText('Drawing saved.',{exact:true}).waitFor();
const saved=JSON.parse(await readFile(target,'utf8'));
assert.deepEqual([saved.entities[0].start,saved.entities[0].end],[{x:-10.5,y:2.25},{x:20,y:32.75}]);
await p.locator('#new-native').click();
await p.locator('#file-input').setInputFiles(target);
await p.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();
assert.match(await p.locator('body').innerText(),/1 entity/);
console.log('PASS packaged macOS arm64 desktop: numeric creation, native IPC filesystem save and reopen (save dialog stubbed)');
} finally { await app.close(); }
