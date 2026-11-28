import {_electron as electron} from 'playwright';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {resolve} from 'node:path';
const app=await electron.launch({executablePath:resolve(process.env.CAD_DESKTOP_PATH||'release/CAD Studio-darwin-arm64/CAD Studio.app/Contents/MacOS/CAD Studio'),args:process.env.CAD_TEST_NO_SANDBOX==='1'?['--no-sandbox']:[],timeout:20000});
try{
 const p=await app.firstWindow();p.setDefaultTimeout(5000);await p.locator('#command-input').fill('polyline 0,0 10,0 10,10');await p.locator('#command-input').press('Enter');await p.locator('#fit').click();for(let i=0;i<3;i++)await p.locator('#zoom-out').click();
 let shape=p.locator('[data-kind="polyline"] .geometry').first();let pts=(await shape.getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));let box=await p.locator('#drawing').boundingBox();
 await p.mouse.click(box.x+(pts[0][0]+pts[1][0])/2,box.y+pts[0][1]);await p.getByTestId('tool-offset').click();await p.getByTestId('offset-distance').fill('2');await p.waitForTimeout(150);
 pts=(await shape.getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));box=await p.locator('#drawing').boundingBox();const scale=(pts[1][0]-pts[0][0])/10;
 await p.mouse.click(box.x+pts[0][0]+5*scale,box.y+pts[0][1]-3*scale);
 const target=resolve('verification/m7-desktop-save.cadstudio');await app.evaluate(({dialog},target)=>{dialog.showSaveDialog=async()=>({canceled:false,filePath:target});},target);
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();let d=JSON.parse(await readFile(target,'utf8'));
 assert.equal(d.entities.length,2);assert.deepEqual(d.entities[1].vertices.map(v=>v.point),[{x:0,y:2},{x:8,y:2},{x:8,y:10}]);assert.notEqual(d.entities[0].id,d.entities[1].id);
 await p.locator('#new-native').click();await p.locator('#file-input').setInputFiles(target);await p.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();assert.deepEqual(JSON.parse(await readFile(target,'utf8')),d);
 console.log('PASS packaged desktop pointer L offset and real IPC filesystem save/reopen; OS dialog stubbed');
}finally{await app.close();}
