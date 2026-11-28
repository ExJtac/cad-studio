import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
const browser=await launchBrowser();try{
 const original=JSON.parse(await readFile('acceptance/fixtures/m10-produced-v4.cadstudio','utf8'));original.entities=original.entities.filter(e=>e.id==='L');
 for(const pick of ['arc','end']){
  const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});
  const page=await ctx.newPage();page.setDefaultTimeout(5000);await page.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');
  await page.locator('#file-input').setInputFiles({name:'rounded.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(original))});await page.getByText('Opened "M10 produced".',{exact:true}).waitFor();await page.locator('#fit').click();await page.getByTestId('tool-fillet').click();await page.getByTestId('corner-scope').selectOption('vertex');await page.getByTestId('fillet-radius').fill('1');await page.waitForTimeout(150);
  const path=await page.locator('[data-kind="polyline"] .geometry').getAttribute('d');const match=path.match(/^M ([^ ]+) ([^ ]+) L ([^ ]+) ([^ ]+)/);assert.ok(match);const pts=[[Number(match[1]),Number(match[2])],[Number(match[3]),Number(match[4])]];const box=await page.locator('#drawing').boundingBox(),scale=(pts[1][0]-pts[0][0])/8;
  const x=pick==='arc'?8+Math.SQRT2:10,y=pick==='arc'?2-Math.SQRT2:2;
  await page.mouse.click(box.x+pts[0][0]+x*scale,box.y+pts[0][1]-y*scale);
  await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();const d=JSON.parse(await page.evaluate(()=>window.testSaved)),vs=d.entities[0].vertices;
  assert.equal(vs.length,4);assert.ok(Math.abs(vs[1].point.x-9)<1e-8&&Math.abs(vs[2].point.y-1)<1e-8);assert.equal(vs[3].bulge,.75);
  await page.locator('#undo').click();await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();assert.deepEqual(JSON.parse(await page.evaluate(()=>window.testSaved)).entities,original.entities);
  console.log(`PASS actual ${pick} pick replaces M10 rounded corner, preserves terminal and undo`);await ctx.close();
 }
}finally{await browser.close();}
