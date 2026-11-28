import {chromium} from 'playwright';
import assert from 'node:assert/strict';
const executablePath=process.env.CAD_CHROME_PATH || (process.platform==='darwin'?'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome':undefined);
const browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:{})});
try {
 const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});
 const p=await ctx.newPage();await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
 async function command(s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 await command('text 0,0 10 90 "  Café  "');
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();
 let d=JSON.parse(await p.evaluate(()=>window.testSaved));assert.equal(d.version,3);assert.equal(d.entities[0].text,'  Café  ');assert.equal(d.entities[0].height,10);assert.equal(d.entities[0].rotation,90);
 await p.locator('[data-kind="text"] .hit-target').click({force:true});
 await command('textedit "  Résumé  "');
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();
 d=JSON.parse(await p.evaluate(()=>window.testSaved));assert.equal(d.entities[0].text,'  Résumé  ');
 await p.locator('#undo').click();await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();
 d=JSON.parse(await p.evaluate(()=>window.testSaved));assert.equal(d.entities[0].text,'  Café  ');
 await p.getByTestId('tool-text').click();
 await p.locator('#coordinate-input').fill('1.23456789,-2.34567891');await p.locator('#coordinate-input').press('Enter');
 assert.equal(await p.locator('#text-position').inputValue(),'1.23456789, -2.34567891');
 await p.locator('#text-content').fill('Fraction');await p.getByTestId('add-text').click();
 await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();
 d=JSON.parse(await p.evaluate(()=>window.testSaved));assert.deepEqual(d.entities[1].position,{x:1.23456789,y:-2.34567891});
 console.log('PASS browser numeric Unicode creation, edit/undo, and fractional text dialog position');
 await ctx.close();
} finally {await browser.close();}
