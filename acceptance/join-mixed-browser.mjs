import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';const browser=await launchBrowser();try{
 async function page(){const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');return [ctx,p];}
 async function save(p){await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();return JSON.parse(await p.evaluate(()=>window.testSaved));}
 {
  const [ctx,p]=await page();await p.locator('#command-input').fill('arc 0,0 5 0 180');await p.locator('#command-input').press('Enter');await p.locator('#fit').click();await p.getByTestId('tool-join').click();await p.getByTestId('join-close').check();await p.waitForTimeout(150);await p.screenshot({path:'verification/join-settings.png',fullPage:true});
  const d=await p.locator('[data-kind="arc"] .geometry').getAttribute('d');const m=d.match(/^M ([^ ]+) ([^ ]+) A ([^ ]+)/);assert.ok(m);const b=await p.locator('#drawing').boundingBox(),r=Number(m[3]);await p.mouse.click(b.x+Number(m[1])-r,b.y+Number(m[2])-r);
  let saved=await save(p);assert.equal(saved.entities.length,1);assert.equal(saved.entities[0].id,'entity-1');assert.equal(saved.entities[0].kind,'circle');assert.equal(saved.entities[0].radius,5);
  await p.locator('#undo').click();saved=await save(p);assert.equal(saved.entities[0].id,'entity-1');assert.equal(saved.entities[0].kind,'arc');assert.equal(saved.entities[0].sweepAngle,180);
  console.log('PASS actual Join Close checkbox+arc pointer keeps ID and undo restores arc');await ctx.close();
 }
 {
  const [ctx,p]=await page();const doc={format:'cad-studio',version:4,name:'Mixed',units:'mm',activeLayerId:'0',layers:[{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:false}],entities:[{id:'seed',layerId:'0',kind:'polyline',closed:false,vertices:[{point:{x:0,y:0},bulge:0},{point:{x:10,y:0},bulge:.75}]},{id:'curve',layerId:'0',kind:'arc',center:{x:15,y:0},radius:5,startAngle:0,sweepAngle:180}]};
  await p.locator('#file-input').setInputFiles({name:'mixed.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});await p.getByText('Opened "Mixed".',{exact:true}).waitFor();await p.locator('#fit').click();
  async function projected(x,y){const pts=(await p.locator('[data-kind="polyline"] .geometry').getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));const b=await p.locator('#drawing').boundingBox(),scale=(pts[1][0]-pts[0][0])/10;return [b.x+pts[0][0]+x*scale,b.y+pts[0][1]-y*scale];}
  await p.mouse.click(...await projected(15,5));await p.getByTestId('tool-join').click();await p.waitForTimeout(150);await p.mouse.click(...await projected(5,0));
  const status=await p.locator('#status').innerText();assert.match(status,/joined/i);assert.match(status,/bulge/i);const d=await save(p);assert.equal(d.entities.length,1);assert.equal(d.entities[0].id,'seed');assert.deepEqual(d.entities[0].vertices,[{point:{x:0,y:0},bulge:0},{point:{x:10,y:0},bulge:-1},{point:{x:20,y:0},bulge:0}]);
  await p.locator('#undo').click();assert.deepEqual((await save(p)).entities,doc.entities);
  console.log('PASS actual reversed arc candidate joins polyline source with signed bulge and undo');await ctx.close();
 }
}finally{await browser.close();}
