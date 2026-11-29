import { launchBrowser } from './browser-launch.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const browser = await launchBrowser();
try {
  const context = await browser.newContext();
  await context.addInitScript(() => { window.showSaveFilePicker = async () => ({ createWritable: async () => ({write: async value => { window.testSaved=value; },close: async () => {},abort: async () => {}}) }); });
  const page = await context.newPage();page.setDefaultTimeout(8000);
  await page.goto(process.env.CAD_BASE_URL || 'http://127.0.0.1:5179/');
  await page.locator('#file-input').setInputFiles({name:'seed.cadstudio',mimeType:'application/json',buffer:readFileSync('verification/m32-browser-seed.cadstudio')});
  await page.getByText('Opened "Untitled drawing".',{exact:true}).waitFor(); await page.locator('#fit').click();
  await page.getByTestId('tool-circle').click();await page.getByTestId('circle-mode').selectOption('ttt');
  await page.getByTestId('grid-snap').uncheck();await page.getByTestId('object-snap').uncheck();
  const at=async(id,fraction)=>page.getByTestId(`entity-${id}`).locator('.geometry').evaluate((element,fraction)=>{
    const a=element.points.getItem(0),b=element.points.getItem(1),ctm=element.getScreenCTM();
    return new DOMPoint(a.x+(b.x-a.x)*fraction,a.y+(b.y-a.y)*fraction).matrixTransform(ctm);
  },fraction);
  const left=await at('horizontal',0),right=await at('horizontal',1),scale=Math.abs(right.x-left.x)/20;
  const contacts=[];
  for(const [id,fraction] of [['horizontal',.55],['vertical',.55]]){
    const q=await at(id,fraction); contacts.push(q);await page.mouse.click(q.x,q.y);
  }
  await page.locator('[data-circle-tangent-operand="2"]').waitFor({state:'attached'});
  const duplicate=await at('horizontal',.55);await page.mouse.click(duplicate.x,duplicate.y);
  assert.match(await page.locator('#status').innerText(),/different|same|duplicate/i);
  assert.equal(await page.locator('[data-circle-tangent-operand]').count(),2);
  const third=await at('diagonal',.4);contacts.push(third);await page.mouse.click(third.x,third.y);
  await page.locator('[data-circle-tangent-operand="3"]').waitFor({state:'attached'});
  await page.getByTestId('circle-preview').waitFor();
  await page.waitForFunction(()=>document.querySelectorAll('[data-testid="circle-tangent-contact"]').length===3);
  const actual=await page.getByTestId('circle-tangent-contact').evaluateAll(es=>es.map(e=>new DOMPoint(Number(e.getAttribute('cx')),Number(e.getAttribute('cy'))).matrixTransform(e.getScreenCTM())));
  actual.forEach((q,i)=>assert.ok(Math.hypot(q.x-contacts[i].x,q.y-contacts[i].y)<=2));
  await page.getByTestId('circle-tangent-create').click();await page.getByText('Circle created.',{exact:true}).waitFor();
  const command=async value=>{await page.locator('#command-input').fill(value);await page.locator('#command-input').press('Enter');};
  await command('circle ttt horizontal 1,0 vertical @-1,1 diagonal @1.6,0.8');
  await page.getByText('Circle created.',{exact:true}).waitFor();
  await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();
  const drawing=JSON.parse(await page.evaluate(()=>window.testSaved));
  const circles=drawing.entities.filter(e=>e.kind==='circle');assert.equal(circles.length,2);
  assert.ok(Math.abs(circles[0].center.x-1)<=2/scale && Math.abs(circles[0].center.y-1)<=2/scale && Math.abs(circles[0].radius-1)<=2/scale);
  assert.ok(Math.abs(circles[1].center.x-1)<1e-10 && Math.abs(circles[1].center.y-1)<1e-10 && Math.abs(circles[1].radius-1)<1e-10);
  console.log('PASS actual three source clicks, contact positions, invalid third retry and exact sequential-relative command');
  await page.locator('#file-input').setInputFiles({name:'seed.cadstudio',mimeType:'application/json',buffer:readFileSync('verification/m32-browser-seed.cadstudio')});
  await page.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();await page.locator('#fit').click();
  await page.getByTestId('tool-circle').click();await page.getByTestId('circle-mode').selectOption('ttt');
  for (const [id,fraction] of [['horizontal',.55],['vertical',.55]]) {const q=await at(id,fraction);await page.mouse.click(q.x,q.y);}
  await page.locator('[data-circle-tangent-operand="2"]').waitFor({state:'attached'});
  await page.locator('#drawing-name').fill('Untitled drawing');await page.locator('#drawing-name').press('Tab');
  await command('circle ttt horizontal 1,0 vertical 0,1 horizontal 2,0');
  assert.match(await page.locator('#status').innerText(),/different|duplicate|same/i);
  assert.equal(await page.locator('[data-circle-tangent-operand]').count(),2);
  await page.locator('#drawing-name').fill('Changed');await page.locator('#drawing-name').press('Tab');
  assert.equal(await page.locator('[data-circle-tangent-operand]').count(),0);
  let q=await at('horizontal',.55);await page.mouse.click(q.x,q.y);
  await page.locator('[data-circle-tangent-operand="1"]').waitFor({state:'attached'});
  await page.getByTestId('circle-mode').selectOption('2p');assert.equal(await page.locator('[data-circle-tangent-operand]').count(),0);
  await page.getByTestId('circle-mode').selectOption('ttt');q=await at('horizontal',.55);await page.mouse.click(q.x,q.y);
  await page.locator('[data-circle-tangent-operand="1"]').waitFor({state:'attached'});
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('#file-input').setInputFiles({name:'seed.cadstudio',mimeType:'application/json',buffer:readFileSync('verification/m32-browser-seed.cadstudio')});
  await page.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();assert.equal(await page.locator('[data-circle-tangent-operand]').count(),0);
  await command('circle ttt horizontal 1,0 vertical 0,1 diagonal 1.6,1.8');
  await page.getByText('Circle created.',{exact:true}).waitFor();
  await page.getByTestId('tool-circle').click();await page.getByTestId('circle-mode').selectOption('ttt');
  q=await at('horizontal',.55);await page.mouse.click(q.x,q.y);await page.locator('[data-circle-tangent-operand="1"]').waitFor({state:'attached'});
  await page.locator('#undo').click();assert.equal(await page.locator('[data-circle-tangent-operand]').count(),0);
  console.log('PASS no-op/failed retain; edit, mode, Open and global Undo clear draft');
  const typed=JSON.parse(readFileSync('verification/m32-browser-seed.cadstudio','utf8'));
  typed.layers.push({id:'hidden',name:'Hidden',color:'#ff0000',visible:false,locked:false},{id:'locked',name:'Locked',color:'#00ff00',visible:true,locked:true});
  typed.entities.push({kind:'circle',id:'source-circle',layerId:'locked',center:{x:2,y:5},radius:1},
    {kind:'circle',id:'hidden-circle',layerId:'hidden',center:{x:8,y:8},radius:1},
    {kind:'polyline',id:'poly',layerId:'0',closed:false,vertices:[{point:{x:-8,y:8},bulge:0},{point:{x:8,y:8},bulge:0}]});
  page.once('dialog',dialog=>dialog.accept());
  await page.locator('#file-input').setInputFiles({name:'typed.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(typed))});
  await page.getByText('Opened "Untitled drawing".',{exact:true}).waitFor();await page.locator('#fit').click();
  const visibleCount=typed.entities.length-1;
  for(const value of [
    'circle ttt horizontal 1,0 vertical 0,1 missing 1,1',
    'circle ttt horizontal 1,0 vertical 0,1 hidden-circle 8,7',
    'circle ttt horizontal 1,0 vertical 0,1 poly 0,8',
    'circle ttt horizontal 1,0 vertical 0,1 diagonal 1.6,1.8 surplus',
  ]) {await command(value);assert.match(await page.locator('#status').innerText(),/visible|exist|source|line|circle|use/i);assert.equal(await page.locator('[data-entity-id]').count(),visibleCount);}
  await page.getByTestId('tool-circle').click();await page.getByTestId('circle-mode').selectOption('ttt');
  for(const [id,fraction] of [['vertical',.6],['horizontal',.6]]){const target=await at(id,fraction);await page.mouse.click(target.x,target.y);}
  await page.locator('[data-circle-tangent-operand="2"]').waitFor({state:'attached'});
  await page.getByTestId('entity-source-circle').locator('.geometry').waitFor({state:'visible'});
  const box=await page.getByTestId('entity-source-circle').locator('.geometry').boundingBox();assert.ok(box);
  await page.mouse.click(box.x+box.width/2,box.y+box.height);
  await page.locator('[data-circle-tangent-operand="3"]').waitFor({state:'attached'});
  assert.equal(await page.getByTestId('entity-source-circle').getAttribute('data-circle-tangent-operand'),'3');
  await page.getByTestId('circle-tangent-create').click();await page.getByText('Circle created.',{exact:true}).waitFor();
  await page.locator('#save-native').click();await page.getByText('Drawing saved.',{exact:true}).waitFor();
  const final=JSON.parse(await page.evaluate(()=>window.testSaved));assert.equal(final.entities.length,typed.entities.length+1);
  const result=final.entities.at(-1);assert.equal(result.layerId,'0');assert.ok(Math.abs(result.center.x-2)<=2/scale && Math.abs(result.center.y-2)<=2/scale && Math.abs(result.radius-2)<=2/scale);
  assert.deepEqual(final.entities.find(e=>e.id==='source-circle'),typed.entities.find(e=>e.id==='source-circle'));
  console.log('PASS typed missing/hidden/unsupported/surplus and actual locked circle source with writable target');
  await context.close();
} finally { await browser.close(); }
