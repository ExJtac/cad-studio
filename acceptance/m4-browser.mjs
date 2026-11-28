import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';
const browser=await launchBrowser();
try {
 const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});
 const p=await ctx.newPage();await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 async function command(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 async function save(){await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();return JSON.parse(await p.evaluate(()=>window.testSaved));}
 await command('line -2,1 @5,0 @0,3 @-5,-3');let d=await save();
 assert.deepEqual(d.entities.map(e=>[e.start,e.end]),[[{x:-2,y:1},{x:3,y:1}],[{x:3,y:1},{x:3,y:4}],[{x:3,y:4},{x:-2,y:1}]]);
 await command('line 10,20 @5<90');d=await save();assert.deepEqual(d.entities.at(-1).end,{x:10,y:25});
 await command('line 10,20 @-5<90');d=await save();assert.deepEqual(d.entities.at(-1).end,{x:10,y:15});
 const prior=JSON.stringify(d.entities);
 await command('line @1,1 5,5');d=await save();assert.equal(JSON.stringify(d.entities),prior);
 await command('line 0,0 @1,1 @1e999,0');d=await save();assert.equal(JSON.stringify(d.entities),prior);
 console.log('PASS sequential relative triangle, polar, missing anchor and nonfinite rollback');
 await ctx.close();
} finally {await browser.close();}
