import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';const browser=await launchBrowser();try{
 async function page(){const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');return [ctx,p];}
 async function setup(p){await p.locator('#command-input').fill('line 1,2 3,4');await p.locator('#command-input').press('Enter');await p.locator('#fit').click();for(let i=0;i<3;i++)await p.locator('#zoom-out').click();const q=(await p.locator('[data-kind="line"] .geometry').getAttribute('points')).split(' ').map(v=>v.split(',').map(Number)),b=await p.locator('#drawing').boundingBox();await p.mouse.click(b.x+(q[0][0]+q[1][0])/2,b.y+(q[0][1]+q[1][1])/2);await p.getByTestId('tool-mirror').click();}
 async function point(p,s){await p.locator('#coordinate-input').fill(s);await p.locator('#coordinate-input').press('Enter');}async function save(p){await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();return JSON.parse(await p.evaluate(()=>window.testSaved));}
 {
  const [ctx,p]=await page();await setup(p);await p.locator('#grid-snap').uncheck();await p.locator('#object-snap').uncheck();await point(p,'0,2');const b=await p.locator('#drawing').boundingBox();await p.mouse.move(b.x+b.width*.7,b.y+b.height*.35);await p.getByTestId('mirror-axis-preview').waitFor();await p.screenshot({path:'verification/mirror-browser.png',fullPage:true});await point(p,'0,2');assert.equal(await p.locator('#status').getAttribute('data-error'),'true');await point(p,'0,4');let d=await save(p);assert.equal(d.entities.length,2);assert.deepEqual([d.entities[0].start,d.entities[0].end],[{x:1,y:2},{x:3,y:4}]);assert.deepEqual([d.entities[1].start,d.entities[1].end],[{x:-1,y:2},{x:-3,y:4}]);assert.notEqual(d.entities[0].id,d.entities[1].id);await p.locator('#undo').click();assert.equal((await save(p)).entities.length,1);
  console.log('PASS mirror keep, failed coincident axis retry and undo');await ctx.close();
 }
 {
  const [ctx,p]=await page();await setup(p);await p.getByTestId('mirror-erase').check();await point(p,'0,2');await point(p,'0,4');let d=await save(p);assert.equal(d.entities.length,1);assert.equal(d.entities[0].id,'entity-1');assert.deepEqual(d.entities[0].start,{x:-1,y:2});
  console.log('PASS mirror erase retains source ID and reflects geometry');await ctx.close();
 }
 {
  const [ctx,p]=await page();await setup(p);await point(p,'0,2');await p.locator('#coordinate-input').press('Escape');assert.equal((await save(p)).entities.length,1);
  console.log('PASS mirror Escape cancels incomplete axis');await ctx.close();
 }
 {
  const [ctx,p]=await page();await setup(p);await p.locator('#grid-snap').uncheck();await p.locator('#object-snap').uncheck();await p.waitForTimeout(150);
  const q=(await p.locator('[data-kind="line"] .geometry').getAttribute('points')).split(' ').map(v=>v.split(',').map(Number)),b=await p.locator('#drawing').boundingBox(),scale=(q[1][0]-q[0][0])/2;
  await p.mouse.click(b.x+q[0][0]-scale,b.y+q[0][1]);await p.mouse.move(b.x+q[0][0]-scale,b.y+q[0][1]-2*scale);assert.ok(await p.getByTestId('mirror-axis-preview').count());await p.mouse.click(b.x+q[0][0]-scale,b.y+q[0][1]-2*scale);
  const d=await save(p);assert.equal(d.entities.length,2);assert.ok(Math.abs(d.entities[1].start.x+1)<2/scale+1e-6&&Math.abs(d.entities[1].start.y-2)<2/scale+1e-6);
  console.log('PASS actual two-pointer mirror axis and preview');await ctx.close();
 }
}finally{await browser.close();}
