import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';const browser=await launchBrowser();
try{
 async function page(){const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');return [ctx,p];}
 async function command(p,s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}
 {
  const [ctx,p]=await page();await command(p,'polyline 0,0 10,0 10,10');await p.locator('#fit').click();await p.getByTestId('tool-fillet').click();await p.getByTestId('corner-scope').selectOption('vertex');await p.getByTestId('fillet-radius').fill('2');await p.waitForTimeout(150);
  const poly=p.locator('[data-kind="polyline"] .geometry');const pts=(await poly.getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));const box=await p.locator('#drawing').boundingBox();await p.mouse.click(box.x+pts[1][0],box.y+pts[1][1]);
  await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();const d=JSON.parse(await p.evaluate(()=>window.testSaved));const vs=d.entities[0].vertices;
  assert.equal(vs.length,4);assert.deepEqual(vs[1].point,{x:8,y:0});assert.ok(Math.abs(vs[1].bulge-(Math.SQRT2-1))<1e-9);assert.deepEqual(vs[2].point,{x:10,y:2});
  console.log('PASS actual vertex fillet creates signed tangent bulge');await ctx.close();
 }
 {
  const [ctx,p]=await page();await command(p,'polyline 0,0 4,0 4,4 8,4');await command(p,'pfillet entity-1 all 3');
  const status=await p.locator('#status').innerText();assert.match(status,/Vertex 2/);assert.match(status,/Vertex 3/);assert.match(status,/unchanged/i);
  await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();const d=JSON.parse(await p.evaluate(()=>window.testSaved));assert.equal(d.entities[0].vertices.length,4);assert.ok(d.entities[0].vertices.every(v=>v.bulge===0));
  console.log('PASS all-corner conflict reports both vertices and preserves geometry');await ctx.close();
 }
}finally{await browser.close();}
