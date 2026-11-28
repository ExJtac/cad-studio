import {launchBrowser} from './browser-launch.mjs';import assert from 'node:assert/strict';const browser=await launchBrowser();try{
 async function page(){const ctx=await browser.newContext();await ctx.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async s=>window.testSaved=s,close:async()=>{},abort:async()=>{}})});});const p=await ctx.newPage();p.setDefaultTimeout(5000);await p.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5173/');return [ctx,p];}
 async function cmd(p,s){await p.locator('#command-input').fill(s);await p.locator('#command-input').press('Enter');}async function save(p){await p.locator('#save-native').click();await p.getByText('Drawing saved.',{exact:true}).waitFor();return JSON.parse(await p.evaluate(()=>window.testSaved));}
 {
  const [ctx,p]=await page();await cmd(p,'line 0,0 10,0');await p.locator('#fit').click();for(let i=0;i<3;i++)await p.locator('#zoom-out').click();await p.getByTestId('tool-break').click();await p.waitForTimeout(150);
  const pts=(await p.locator('[data-kind="line"] .geometry').getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));const b=await p.locator('#drawing').boundingBox(),scale=(pts[1][0]-pts[0][0])/10;const pos=(x,y)=>[b.x+pts[0][0]+x*scale,b.y+pts[0][1]-y*scale];
  await p.mouse.click(...pos(3,0));await p.getByTestId('break-first-marker').waitFor();await p.getByTestId('break-first').click();await p.mouse.click(...pos(4,2));await p.getByTestId('break-first-marker').waitFor();await p.screenshot({path:'verification/break-browser.png',fullPage:true});await p.mouse.click(...pos(7,-2));
  const d=await save(p);assert.equal(d.entities.length,2);assert.deepEqual(d.entities[0].start,{x:0,y:0});assert.ok(Math.abs(d.entities[0].end.x-4)<1/scale+1e-6&&d.entities[0].end.y===0);assert.ok(Math.abs(d.entities[1].start.x-7)<1/scale+1e-6&&d.entities[1].start.y===0);assert.deepEqual(d.entities[1].end,{x:10,y:0});await p.locator('#undo').click();assert.equal((await save(p)).entities.length,1);
  console.log('PASS pointer Break first override and off-curve second projection, atomic undo');await ctx.close();
 }
 {
  const [ctx,p]=await page();if(process.env.CAD_BROWSER==='webkit')await p.setViewportSize({width:1280,height:721});await cmd(p,'circle 0,0 5');await p.locator('#fit').click();for(let i=0;i<2;i++)await p.locator('#zoom-out').click();await p.getByTestId('tool-break').click();await p.waitForTimeout(150);
  const e=p.locator('[data-kind="circle"] .geometry');const [cx,cy,r]=await Promise.all(['cx','cy','r'].map(k=>e.getAttribute(k))).then(v=>v.map(Number));const b=await p.locator('#drawing').boundingBox();await p.mouse.click(b.x+cx+r,b.y+cy);await p.getByTestId('break-first-marker').waitFor();await p.mouse.click(b.x+cx,b.y+cy);assert.equal(await p.locator('#status').getAttribute('data-error'),'true');assert.equal(await p.getByTestId('break-first-marker').count(),1);await p.mouse.click(b.x+cx,b.y+cy-r);
  const d=await save(p);assert.equal(d.entities.length,1);assert.equal(d.entities[0].kind,'arc');assert.ok(Math.abs(d.entities[0].startAngle-90)<1e-8&&Math.abs(d.entities[0].sweepAngle-270)<1e-8);
  console.log('PASS failed center projection retains marker and retry cuts circle CCW');await ctx.close();
 }
 {
  const [ctx,p]=await page();await cmd(p,'line 0,0 10,0');await p.locator('#fit').click();for(let i=0;i<3;i++)await p.locator('#zoom-out').click();await p.getByTestId('tool-breakatpoint').click();await p.waitForTimeout(150);
  const pts=(await p.locator('[data-kind="line"] .geometry').getAttribute('points')).split(' ').map(v=>v.split(',').map(Number));const b=await p.locator('#drawing').boundingBox(),scale=(pts[1][0]-pts[0][0])/10,pos=(x,y)=>[b.x+pts[0][0]+x*scale,b.y+pts[0][1]-y*scale];
  await p.mouse.click(...pos(3,0));await p.mouse.click(...pos(6,2));const d=await save(p);assert.equal(d.entities.length,2);assert.ok(Math.abs(d.entities[0].end.x-6)<1/scale+1e-6);assert.equal(d.entities[0].end.y,0);assert.equal(d.entities[1].start.y,0);assert.ok(Math.abs(d.entities[1].start.x-d.entities[0].end.x)<1e-12);
  console.log('PASS actual Break at Point projects off-curve and splits with shared endpoint');await ctx.close();
 }
}finally{await browser.close();}
