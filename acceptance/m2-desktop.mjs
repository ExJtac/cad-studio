import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
const executablePath=resolve(process.env.CAD_DESKTOP_PATH || 'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio');
const app=await electron.launch({executablePath,timeout:15000});
try {
 const p=await app.firstWindow();
 async function command(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 await command('line 0,0 100,0');
 const points=await p.locator('#entities polyline.geometry').first().getAttribute('points');const [x,y]=points.split(' ')[0].split(',').map(Number);const box=await p.locator('#drawing').boundingBox();
 await p.mouse.click(box.x+x+100,box.y+y);
 await command('copy 0,20');await command('rotate 0,0 90');await command('scale 0,0 2');await command('arc 0,0 10 350 30');
 const target=resolve('verification/m2-desktop-save.cadstudio');
 await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();
 const d=JSON.parse(await readFile(target,'utf8'));
 assert.equal(d.version,2);assert.equal(d.entities.length,3);
 assert.equal(d.entities[2].kind,'arc');assert.equal(d.entities[2].startAngle,350);assert.equal(d.entities[2].sweepAngle,40);
 const c=d.entities[1];assert.ok(Math.abs(c.start.x+40)<1e-9&&Math.abs(c.end.y-200)<1e-9);
 await p.locator('#new-native').click();await p.locator('#file-input').setInputFiles(target);
 await p.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();
 assert.match(await p.locator('body').innerText(),/3 entities/);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();
 assert.deepEqual(JSON.parse(await readFile(target,'utf8')),d);
 console.log('PASS packaged macOS M2: copy/rotate/scale/ARC, real IPC filesystem save and reopen; OS dialog stubbed');
} finally {await app.close();}
