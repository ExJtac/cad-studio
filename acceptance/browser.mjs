import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const executablePath = process.env.CAD_CHROME_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : undefined);
const baseURL = process.env.CAD_BASE_URL || 'http://127.0.0.1:5173/';
const browser = await chromium.launch({headless:true,...(executablePath ? {executablePath} : {})});
try {
async function context(mode) {
  const ctx = await browser.newContext({acceptDownloads:true});
  await ctx.addInitScript((mode) => {
    window.showSaveFilePicker = async () => {
      if (mode === 'cancel') throw new DOMException('Cancelled','AbortError');
      return {createWritable: async () => ({write:async (source) => {if(mode==='fail') throw Error('disk full'); window.testSaved=source;}, close:async()=>{}, abort:async()=>{}})};
    };
  },mode);
  const p = await ctx.newPage(); await p.goto(baseURL);
  return [ctx,p];
}
async function draw(p) {await p.locator('#command-input').fill('line 0,0 100,0');await p.locator('#command-input').press('Enter');await p.getByText('Line created.',{exact:true}).waitFor();}
for (const mode of ['cancel','fail','success']) {
  const [ctx,p]=await context(mode); await draw(p);
  await p.locator('#save-native').click();
  await p.getByText(mode==='cancel'?'Save canceled.':mode==='fail'?'disk full':'Drawing saved.',{exact:true}).waitFor();
  let prompted=false;p.on('dialog', async d=>{prompted=true;await d.dismiss();});
  await p.locator('#new-native').click();
  assert.equal(prompted,mode!=='success',`${mode} discard prompt`);
  console.log(`PASS save ${mode}: discard prompt ${prompted}`);
  await ctx.close();
}
{
 const [ctx,p]=await context('success');await draw(p);
 await p.locator('#file-input').setInputFiles({name:'bad.cadstudio',mimeType:'application/json',buffer:Buffer.from('{')});
 await p.getByText('The drawing is not valid JSON.',{exact:true}).waitFor();
 assert.equal(await p.locator('#undo').isEnabled(),true);
 await p.locator('#undo').click();
 assert.match(await p.locator('body').innerText(),/0 entities/);
 console.log('PASS malformed import preserves prior drawing and history');
 await ctx.close();
}
{
 const [ctx,p]=await context('success'); await draw(p);
 await p.screenshot({path:'verification/browser.png',fullPage:true});
 await p.locator('#save-native').click(); await p.getByText('Drawing saved.',{exact:true}).waitFor();
 const saved=await p.evaluate(()=>window.testSaved);
 assert.equal(JSON.parse(saved).entities[0].end.x,100);
 await p.locator('#new-native').click();
 await p.locator('#file-input').setInputFiles({name:'drawing.cadstudio',mimeType:'application/json',buffer:Buffer.from(saved)});
 await p.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();
 assert.match(await p.locator('body').innerText(),/1 entity/);
 console.log('PASS confirmed save and native reopen preserve numeric line');
 await ctx.close();
}
{
 const [ctx,p]=await context('success'); await draw(p);
 await p.locator('#fit').click();
 await p.locator('#export').click(); await p.locator('#export-scale').selectOption('2');
 const download = p.waitForEvent('download'); await p.locator('#export-svg').click();
 const svg=await readFile(await (await download).path(),'utf8');
 assert.match(svg,/width="70mm" height="20mm"/);
 assert.match(svg,/<polyline points="10,10 60,10"/);
 console.log('PASS browser SVG export at 1:2 after Fit has 50 mm geometry');
 await ctx.close();
}
for (const zoom of [0,3]) {
 const [ctx,p]=await context('success'); await draw(p);
 await p.locator('#grid-snap').uncheck();
 for(let i=0;i<zoom;i++) await p.locator('#zoom-in').click();
 const start=await p.locator('#entities polyline.geometry').first().getAttribute('points');
 const [x,y]=start.split(' ')[0].split(',').map(Number);
 const box=await p.locator('#drawing').boundingBox();
 await p.getByTestId('tool-line').click();
 await p.mouse.click(box.x+x+4,box.y+y+3);
 await p.locator('#coordinate-input').fill('10,20'); await p.locator('#coordinate-input').press('Enter');
 await p.getByText('Line created.',{exact:true}).waitFor();
 await p.locator('#save-native').click(); await p.getByText('Drawing saved.',{exact:true}).waitFor();
 const saved=JSON.parse(await p.evaluate(()=>window.testSaved));
 assert.deepEqual(saved.entities[1].start,{x:0,y:0});
 assert.deepEqual(saved.entities[1].end,{x:10,y:20});
 console.log(`PASS endpoint snap 5 pixels away at zoom step ${zoom}`);
 await ctx.close();
}
} finally { await browser.close(); }
