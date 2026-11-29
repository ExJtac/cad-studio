import {launchBrowser} from './browser-launch.mjs';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const browser=await launchBrowser();
try{
 const context=await browser.newContext(),errors=[];context.on('page',p=>p.on('pageerror',e=>errors.push(String(e))));
 await context.addInitScript(()=>{window.showSaveFilePicker=async()=>({createWritable:async()=>({write:async value=>{window.testSaved=value;},close:async()=>{},abort:async()=>{}})});});
 const page=await context.newPage();page.setDefaultTimeout(8000);await page.goto(process.env.CAD_BASE_URL||'http://127.0.0.1:5179/');
 const seed=readFileSync('verification/m30-browser-seed.cadstudio');await page.locator('#file-input').setInputFiles({name:'seed.cadstudio',mimeType:'application/json',buffer:seed});await page.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();
 const command=async v=>{await page.locator('#command-input').fill(v);await page.locator('#command-input').press('Enter');};
 const coordinate=async v=>{await page.locator('#coordinate-input').fill(v);await page.locator('#coordinate-input').press('Enter');};
 await command('polyline mixed 0,0 arc direction 1,1 @5,-1');await page.getByText('Polyline created.',{exact:true}).waitFor();
 await command('arc continue @6,0');await page.getByText('Arc created.',{exact:true}).waitFor();
 await command('polyline mixed 20,0 arc radius -5 cw @6,0');await page.getByText('Polyline created.',{exact:true}).waitFor();
 await command('arc continue @-1,-7');await page.getByText('Arc created.',{exact:true}).waitFor();
 await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();
 let doc=JSON.parse(await page.evaluate(()=>window.testSaved)),polys=doc.entities.filter(e=>e.kind==='polyline');assert.equal(polys.length,2);
 assert.ok(Math.abs(polys[0].vertices[0].bulge+(Math.SQRT2-1))<1e-10);assert.deepEqual(polys[0].vertices[1].point,{x:6,y:0});
 const continued=doc.entities.filter(e=>e.kind==='arc');assert.ok(Math.abs(continued[0].center.x-9)<1e-8&&Math.abs(continued[0].center.y-3)<1e-8);
 assert.ok(Math.abs(continued[1].center.x-29)<1e-8&&Math.abs(continued[1].center.y+4)<1e-8);
 assert.ok(Math.abs(polys[1].vertices[0].bulge+3)<1e-10);assert.deepEqual(polys[1].vertices[1].point,{x:26,y:0});
 console.log('PASS relative D→E numeric direction/radius and public curved continuation');
 await page.locator('#file-input').setInputFiles({name:'seed.cadstudio',mimeType:'application/json',buffer:seed});await page.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();await page.locator('#fit').click();
 await page.getByTestId('tool-polyline').click();await page.getByTestId('polyline-mode').selectOption('direction');await page.getByTestId('grid-snap').uncheck();await page.getByTestId('object-snap').uncheck();
 const ends=await page.getByTestId('entity-reference').locator('.geometry').evaluate(e=>{const a=e.points.getItem(0),b=e.points.getItem(1),m=e.getScreenCTM();return[new DOMPoint(a.x,a.y).matrixTransform(m),new DOMPoint(b.x,b.y).matrixTransform(m)];});
 const scale=(ends[1].x-ends[0].x)/10,screen=(x,y)=>({x:ends[0].x+x*scale,y:ends[0].y-y*scale});
 for(const [x,y] of [[1,0],[2,1]]){const q=screen(x,y);await page.mouse.click(q.x,q.y);}
 await page.getByTestId('polyline-direction').waitFor();const end=screen(7,0);await page.mouse.move(end.x,end.y);await page.getByTestId('polyline-preview').waitFor();await page.mouse.click(end.x,end.y);
 await page.getByTestId('polyline-finish').click();await page.getByText('Polyline created.',{exact:true}).waitFor();
 await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();
 doc=JSON.parse(await page.evaluate(()=>window.testSaved));const actual=doc.entities.filter(e=>e.kind==='polyline').at(-1);
 assert.equal(actual.vertices.length,2);assert.ok(Math.abs(actual.vertices[0].bulge+(Math.SQRT2-1))<.03);
 assert.ok(Math.abs(actual.vertices[1].point.x-7)<=2/scale&&Math.abs(actual.vertices[1].point.y)<=2/scale);
 console.log('PASS actual first-segment direction/endpoint pointer picks, marker and shared preview');
 await page.getByTestId('tool-polyline').click();await page.getByTestId('polyline-mode').selectOption('line');await coordinate('0,0');await coordinate('4,0');
 await page.getByTestId('polyline-mode').selectOption('direction');await coordinate('5,1');await page.getByTestId('polyline-direction').waitFor();
 await page.getByTestId('polyline-mode').selectOption('3p');assert.equal(await page.getByTestId('polyline-direction').count(),0);await coordinate('5,1');await page.getByTestId('polyline-through').waitFor();
 await page.getByTestId('polyline-mode').selectOption('direction');assert.equal(await page.getByTestId('polyline-through').count(),0);await coordinate('5,1');await page.getByTestId('polyline-direction').waitFor();
 await page.getByTestId('polyline-undo').click();assert.equal(await page.getByTestId('polyline-direction').count(),0);await page.getByTestId('polyline-start').waitFor();
 await page.getByTestId('polyline-mode').selectOption('radius');await page.getByTestId('polyline-radius').fill('-5');await page.getByTestId('polyline-clockwise').check();await coordinate('6,0');
 await page.getByTestId('polyline-finish').click();await page.getByText('Polyline created.',{exact:true}).waitFor();
 await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();doc=JSON.parse(await page.evaluate(()=>window.testSaved));
 assert.ok(Math.abs(doc.entities.filter(e=>e.kind==='polyline').at(-1).vertices[0].bulge+3)<1e-10);
 console.log('PASS tagged pending role switches/Undo and signed radius toolbar');
 const existing=await page.locator('[data-kind="polyline"]').count();
 for(const invalid of ['polyline mixed 0,0 arc radius 5 sideways 6,0','polyline mixed 0,0 arc radius 0 cw 6,0','polyline mixed 0,0 arc direction 1,1 6,0 extra']){
  await command(invalid);assert.match(await page.locator('#status').innerText(),/use|radius|positive|direction|orientation/i);assert.equal(await page.locator('[data-kind="polyline"]').count(),existing);
 }
 await page.getByTestId('tool-polyline').click();await page.getByTestId('polyline-mode').selectOption('direction');
 await coordinate('0,0');await coordinate('1,1');await coordinate('2,2');
 assert.match(await page.locator('#status').innerText(),/collinear|parallel|tangent|circle/i);await page.getByTestId('polyline-direction').waitFor();
 await page.locator('#drawing-name').fill('Untitled drawing');await page.locator('#drawing-name').press('Tab');
 await command('circle 0,0 -1');assert.match(await page.locator('#status').innerText(),/radius|positive/i);await page.getByTestId('polyline-direction').waitFor();
 await coordinate('6,0');await page.getByTestId('polyline-finish').click();await page.getByText('Polyline created.',{exact:true}).waitFor();
 await page.getByTestId('layer-0').getByRole('button',{name:/Lock layer/}).click();
 await page.getByTestId('tool-polyline').click();await page.getByTestId('polyline-mode').selectOption('direction');await coordinate('0,0');await coordinate('1,1');await coordinate('6,0');
 await page.getByTestId('polyline-finish').click();assert.match(await page.locator('#status').innerText(),/locked/i);await page.getByTestId('polyline-start').waitFor();
 await page.getByTestId('layer-0').getByRole('button',{name:/Unlock layer/}).click();assert.equal(await page.getByTestId('polyline-start').count(),0);
 await page.getByTestId('tool-polyline').click();await page.getByTestId('polyline-mode').selectOption('direction');await coordinate('0,0');await coordinate('1,1');await coordinate('6,0');await page.getByTestId('polyline-finish').click();await page.getByText('Polyline created.',{exact:true}).waitFor();
 console.log('PASS strict grammar, failed direction retry/no-op retention and locked Finish recovery');
 for(const mixed of [false,true]){
  await page.getByTestId('tool-polyline').click();await page.getByTestId('polyline-mode').selectOption('line');await coordinate('0,0');await coordinate('4,0');
  await page.getByTestId('polyline-mode').selectOption('direction');await coordinate('5,-2');await page.getByTestId('polyline-direction').waitFor();
  await command('polyline mixed 0,0 arc radius 5 invalid 6,0');assert.match(await page.locator('#status').innerText(),/orientation|ccw|cw/i);await page.getByTestId('polyline-direction').waitFor();
  await command(mixed?'polyline mixed @1,0 line @2,0':'polyline @1,0 @2,0');await page.getByText('Polyline created.',{exact:true}).waitFor();
  await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();
  const saved=JSON.parse(await page.evaluate(()=>window.testSaved)),last=saved.entities.filter(e=>e.kind==='polyline').at(-1);
  assert.deepEqual(last.vertices.map(v=>v.point),[{x:6,y:-2},{x:8,y:-2}]);
 }
 console.log('PASS invalid direction token preserves draft; legacy/mixed first relative token uses pending direction');
 assert.deepEqual(errors,[]);await context.close();
}finally{await browser.close();}
