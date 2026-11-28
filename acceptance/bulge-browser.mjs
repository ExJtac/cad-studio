import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';
const browser=await launchBrowser();try{
 const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});
 const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 await p.locator('#command-input').fill('polyline 0,0 10,0');await p.locator('#command-input').press('Enter');await p.locator('#fit').click();
 const box=await p.locator('#drawing').boundingBox();await p.mouse.move(box.x+4,box.y+4);await p.mouse.down();await p.mouse.move(box.x+box.width-4,box.y+box.height-4,{steps:5});await p.mouse.up();
 await p.getByTestId('edit-vertices').fill('0,0 | 1\n10,0 | 0.75');await p.getByTestId('apply-geometry-edit').click();
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();let d=JSON.parse(await p.evaluate(()=>window.testSaved));
 assert.equal(d.version,14);assert.deepEqual(d.entities[0].vertices,[{point:{x:0,y:0},bulge:1},{point:{x:10,y:0},bulge:.75}]);assert.equal(d.entities[0].closed,false);
 await p.locator('#undo').click();await p.locator('#redo').click();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();assert.deepEqual(JSON.parse(await p.evaluate(()=>window.testSaved)),d);
 console.log('PASS browser Properties signed bulge edit, dormant terminal, undo/redo and native save');await ctx.close();
}finally{await browser.close();}
