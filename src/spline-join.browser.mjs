import {launchBrowser} from '../acceptance/browser-launch.mjs';
import assert from 'node:assert/strict';
const browser=await launchBrowser();
try {
 const context=await browser.newContext(),errors=[];context.on('page',page=>page.on('pageerror',error=>errors.push(String(error))));
 await context.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async value=>{window.testSaved=value;},close:async()=>{},abort:async()=>{}})});});
 const seed={format:'cad-studio',version:19,mirrorText:false,name:'Join test',units:'mm',activeLayerId:'0',layers:[{id:'0',name:'0',color:'#b5d9e8',visible:true,locked:false}],blocks:[],entities:[
  {kind:'spline',id:'source',layerId:'0',form:'open',degree:2,controlPoints:[{x:10,y:0},{x:10,y:10},{x:0,y:10}],knots:[0,0,0,1,1,1],weights:[1,Math.SQRT1_2,1]},
  {kind:'polyline',id:'wide',layerId:'0',closed:false,vertices:[{point:{x:0,y:10},bulge:0,width:{start:2,end:4}},{point:{x:-10,y:10},bulge:0}]}]};
 await context.addInitScript(()=>{window.gestureTrace=[];for(const type of ['pointerdown','pointermove','pointerup'])document.addEventListener(type,event=>window.gestureTrace.push({type,x:event.clientX,y:event.clientY,tag:event.target?.tagName,under:document.elementFromPoint(event.clientX,event.clientY)?.tagName,target:event.target?.closest?.('[data-entity-id]')?.getAttribute('data-entity-id'),hit:document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-entity-id]')?.getAttribute('data-entity-id')}),true);});
 const page=await context.newPage();page.setDefaultTimeout(8000);await page.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5179/');
 await page.locator('#file-input').setInputFiles({name:'seed.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(seed))});await page.getByText('Opened "Join test".',{exact:true}).waitFor();await page.locator('#fit').click();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const save=async()=>{await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();return JSON.parse(await page.evaluate(()=>window.testSaved));};
 async function point(id){return page.getByTestId(`entity-${id}`).locator('.geometry').first().evaluate((e,id)=>{if(id!=='wide'&&e.getTotalLength){const q=e.getPointAtLength(e.getTotalLength()/2);return new DOMPoint(q.x,q.y).matrixTransform(e.getScreenCTM());}const b=e.getBBox();return new DOMPoint(b.x+b.width/2,b.y+b.height/2).matrixTransform(e.getScreenCTM());},id);}
 const wide=await point('wide');assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-entity-id]')?.getAttribute('data-entity-id'),wide),'wide');await page.mouse.click(wide.x,wide.y);assert.ok(await page.getByTestId('entity-wide').locator('.selected').count(),JSON.stringify(await page.evaluate(()=>window.gestureTrace)));await page.getByTestId('tool-join').click();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const source=await point('source');assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.closest('[data-entity-id]')?.getAttribute('data-entity-id'),source),'source');await page.mouse.click(source.x,source.y);
 assert.match(await page.locator('#status').innerText(),/width/i);let doc=await save();assert.equal(doc.entities.length,1);assert.equal(doc.entities[0].id,'source');assert.equal(doc.entities[0].kind,'spline');assert.equal(doc.entities[0].fit,undefined);
 await page.locator('#undo').click();doc=await save();assert.deepEqual(doc.entities,seed.entities);
 await page.getByTestId('tool-select').click();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
 const selectedSource=await point('source'),selectedWide=await point('wide');await page.mouse.click(selectedSource.x,selectedSource.y);await page.keyboard.down('Shift');await page.mouse.click(selectedWide.x,selectedWide.y);await page.keyboard.up('Shift');
 await page.getByTestId('tool-join').click();await page.getByTestId('join-multiple').click();assert.match(await page.locator('#status').innerText(),/joined/i);
 doc=await save();assert.equal(doc.entities.length,1);assert.equal(doc.entities[0].id,'source');assert.equal(doc.entities[0].kind,'spline');await page.locator('#undo').click();doc=await save();assert.deepEqual(doc.entities,seed.entities);
 const command=async value=>{await page.locator('#command-input').fill(value);await page.locator('#command-input').press('Enter');};
 await command('ellipticalarc 20,0 24,0 2 0 90');await command('ellipticalarc 20,0 16,0 2 0 90');
 await command('join entity-1 entity-2');doc=await save();let ellipse=doc.entities.find(e=>e.id==='entity-1');assert.equal(ellipse.kind,'ellipse');assert.ok(Math.abs(ellipse.sweepParameter-1.5*Math.PI)<1e-10);
 await command('join entity-1 close');doc=await save();ellipse=doc.entities.find(e=>e.id==='entity-1');assert.equal(ellipse.kind,'ellipse');assert.ok(Math.abs(ellipse.sweepParameter-2*Math.PI)<1e-10);
 await page.locator('#undo').click();await page.locator('#undo').click();doc=await save();assert.equal(doc.entities.filter(e=>e.kind==='ellipse').length,2);
 assert.deepEqual(errors,[]);console.log('PASS actual source and multiple spline Join, width-loss notice, ellipse gap/Close and native Undo');await context.close();
}finally{await browser.close();}
