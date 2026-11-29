import { launchBrowser } from './browser-launch.mjs';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const browser = await launchBrowser();
try {
  const context = await browser.newContext();
  await context.addInitScript(() => { window.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async value => { window.testSaved = value; }, close: async () => {}, abort: async () => {} }) }); });
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  await page.goto(process.env.CAD_BASE_URL || 'http://127.0.0.1:5179/');
  await page.locator('#file-input').setInputFiles({ name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m31-browser-seed.cadstudio') });
  await page.getByText('Opened "Untitled drawing".', { exact: true }).waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-circle').click(); await page.getByTestId('circle-mode').selectOption('ttr');
  await page.getByTestId('grid-snap').uncheck(); await page.getByTestId('object-snap').uncheck();
  const at = async (id,fraction) => page.getByTestId(`entity-${id}`).locator('.geometry').evaluate((element,fraction) => {
    const a = element.points.getItem(0), b = element.points.getItem(1), ctm = element.getScreenCTM();
    return new DOMPoint(a.x+(b.x-a.x)*fraction,a.y+(b.y-a.y)*fraction).matrixTransform(ctm);
  }, fraction);
  const lineStart = await at('horizontal',0), lineEnd = await at('horizontal',1);
  const scale = Math.abs(lineEnd.x - lineStart.x) / 20;
  let q = await at('horizontal',.6); const horizontalPick = q; await page.mouse.click(q.x,q.y);
  await page.locator('[data-circle-tangent-operand="1"]').waitFor({ state: 'attached' });
  await page.mouse.click(q.x,q.y);
  assert.match(await page.locator('#status').innerText(), /different/i);
  assert.equal(await page.locator('[data-circle-tangent-operand="1"]').count(),1);
  q = await at('vertical',.6); const verticalPick = q; await page.mouse.click(q.x,q.y);
  await page.locator('[data-circle-tangent-operand="2"]').waitFor({ state: 'attached' });
  await page.getByTestId('circle-tangent-radius').fill('0');
  await page.getByTestId('circle-tangent-create').click();
  assert.match(await page.locator('#status').innerText(), /positive|radius/i);
  assert.equal(await page.locator('[data-circle-tangent-operand]').count(),2);
  await page.getByTestId('circle-tangent-radius').fill('2');
  await page.getByTestId('circle-preview').waitFor();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="circle-tangent-contact"]').length === 2);
  const contacts = await page.getByTestId('circle-tangent-contact').evaluateAll(es => es.map(e => new DOMPoint(Number(e.getAttribute('cx')), Number(e.getAttribute('cy'))).matrixTransform(e.getScreenCTM())));
  for (const [actual,expected] of [[contacts[0],horizontalPick],[contacts[1],verticalPick]]) {
    assert.ok(Math.hypot(actual.x-expected.x, actual.y-expected.y) <= 2);
  }
  await page.getByTestId('circle-tangent-create').click();
  await page.getByText('Circle created.', { exact: true }).waitFor();
  const command = async value => { await page.locator('#command-input').fill(value); await page.locator('#command-input').press('Enter'); };
  await command('circle ttr horizontal 2,0 vertical @-2,2 2');
  await page.getByText('Circle created.', { exact: true }).waitFor();
  await page.locator('#save-native').click(); await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const drawing = JSON.parse(await page.evaluate(() => window.testSaved));
  const circles = drawing.entities.filter(e => e.kind === 'circle' && e.id !== 'source-circle');
  assert.equal(circles.length,2);
  assert.ok(Math.abs(circles[0].center.x-2) <= 2/scale); assert.ok(Math.abs(circles[0].center.y-2) <= 2/scale);
  assert.equal(circles[0].radius,2);
  assert.ok(Math.abs(circles[1].center.x-2)<1e-12); assert.ok(Math.abs(circles[1].center.y-2)<1e-12); assert.equal(circles[1].radius,2);
  console.log('PASS actual two source clicks, invalid second/radius recovery, contact preview and relative numeric TTR');
  await page.locator('#file-input').setInputFiles({ name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m31-browser-seed.cadstudio') });
  await page.getByText('Opened "Untitled drawing".', { exact: true }).waitFor(); await page.locator('#fit').click();
  await page.getByTestId('tool-circle').click(); await page.getByTestId('circle-mode').selectOption('ttr');
  q = await at('horizontal',.6); await page.mouse.click(q.x,q.y);
  await page.locator('[data-circle-tangent-operand="1"]').waitFor({ state: 'attached' });
  await page.getByTestId('entity-source-circle').locator('.geometry').waitFor({ state: 'visible' });
  const circleBox = await page.getByTestId('entity-source-circle').locator('.geometry').boundingBox();
  assert.ok(circleBox);
  q = {x:circleBox.x+circleBox.width,y:circleBox.y+circleBox.height/2};
  await page.mouse.click(q.x,q.y);
  await page.locator('[data-circle-tangent-operand="2"]').waitFor({ state: 'attached' });
  assert.equal(await page.getByTestId('entity-source-circle').getAttribute('data-circle-tangent-operand'),'2');
  await page.getByTestId('circle-tangent-radius').fill('2');
  await page.getByTestId('circle-tangent-create').click();
  await page.getByText('Circle created.', { exact: true }).waitFor();
  await page.locator('#save-native').click(); await page.getByText('Drawing saved.', { exact:true }).waitFor();
  const lineCircle = JSON.parse(await page.evaluate(() => window.testSaved));
  const newCircle = lineCircle.entities.find(e => e.kind === 'circle' && e.id !== 'source-circle');
  assert.ok(Math.abs(newCircle.center.x)<1e-12 && Math.abs(newCircle.center.y-2)<1e-12); assert.equal(newCircle.radius,2);
  assert.deepEqual(lineCircle.entities.find(e => e.id === 'source-circle'), {kind:'circle',id:'source-circle',layerId:'0',center:{x:0,y:5},radius:1});
  console.log('PASS actual LINE/CIRCLE source clicks');
  await page.locator('#file-input').setInputFiles({ name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m31-browser-seed.cadstudio') });
  await page.getByText('Opened "Untitled drawing".', { exact: true }).waitFor(); await page.locator('#fit').click();
  await page.getByTestId('tool-circle').click(); await page.getByTestId('circle-mode').selectOption('ttr');
  q = await at('horizontal',.6); await page.mouse.click(q.x,q.y);
  await page.locator('[data-circle-tangent-operand="1"]').waitFor({ state: 'attached' });
  await page.locator('#drawing-name').fill('Untitled drawing'); await page.locator('#drawing-name').press('Tab');
  await command('circle ttr horizontal 2,0 horizontal 2,0 2');
  assert.match(await page.locator('#status').innerText(), /different|same/i);
  assert.equal(await page.locator('[data-circle-tangent-operand="1"]').count(),1);
  await command('circle ttr horizontal 2,0 vertical 0,2 2 surplus');
  assert.match(await page.locator('#status').innerText(), /Use circle/i);
  assert.equal(await page.locator('[data-circle-tangent-operand="1"]').count(),1);
  await page.locator('#drawing-name').fill('Changed'); await page.locator('#drawing-name').press('Tab');
  assert.equal(await page.locator('[data-circle-tangent-operand]').count(),0);
  q = await at('horizontal',.6); await page.mouse.click(q.x,q.y);
  await page.locator('[data-circle-tangent-operand="1"]').waitFor({ state: 'attached' });
  await page.getByTestId('circle-mode').selectOption('2p');
  assert.equal(await page.locator('[data-circle-tangent-operand]').count(),0);
  await page.getByTestId('circle-mode').selectOption('ttr');
  q = await at('horizontal',.6); await page.mouse.click(q.x,q.y);
  await page.locator('[data-circle-tangent-operand="1"]').waitFor({ state: 'attached' });
  await page.locator('#undo').click();
  assert.equal(await page.locator('[data-circle-tangent-operand]').count(),0);
  console.log('PASS no-op/failed command retain and edit/mode/global Undo clear staged operand');
  q = await at('horizontal',.6); await page.mouse.click(q.x,q.y);
  await page.locator('[data-circle-tangent-operand="1"]').waitFor({ state: 'attached' });
  const typed = JSON.parse(readFileSync('verification/m31-browser-seed.cadstudio','utf8'));
  typed.layers.push({ id:'hidden',name:'Hidden',color:'#ff0000',visible:false,locked:false },{ id:'locked',name:'Locked',color:'#00ff00',visible:true,locked:true });
  typed.entities.push({ id:'hidden-line',layerId:'hidden',kind:'line',start:{x:-10,y:4},end:{x:10,y:4} },
    { id:'locked-line',layerId:'locked',kind:'line',start:{x:-10,y:4},end:{x:10,y:4} },
    { id:'poly',layerId:'0',kind:'polyline',closed:false,vertices:[{point:{x:-10,y:8},bulge:0},{point:{x:10,y:8},bulge:0}] });
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#file-input').setInputFiles({ name:'typed.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(typed)) });
  await page.getByText('Opened "Untitled drawing".', { exact:true }).waitFor();
  assert.equal(await page.locator('[data-circle-tangent-operand]').count(),0);
  const originalCount = typed.entities.length;
  for (const [value,error] of [
    ['circle ttr horizontal 0,0 missing 0,4 2', /visible|exist|source/i],
    ['circle ttr horizontal 0,0 hidden-line 0,4 2', /visible|exist|source/i],
    ['circle ttr horizontal 0,0 poly 0,8 2', /line|circle|support/i],
  ]) { await command(value); assert.match(await page.locator('#status').innerText(),error); assert.equal(await page.locator('[data-entity-id]').count(),originalCount-1); }
  await command('circle ttr horizontal -2,0 locked-line 2,4 2');
  await page.getByText('Circle created.', { exact:true }).waitFor();
  await page.locator('#save-native').click(); await page.getByText('Drawing saved.', { exact:true }).waitFor();
  const final = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(final.entities.length,originalCount+1);
  const lockedResult = final.entities.filter(e => e.kind === 'circle' && e.id !== 'source-circle').at(-1);
  assert.equal(lockedResult.layerId,'0'); assert.ok(Math.abs(lockedResult.center.x)<1e-12); assert.ok(Math.abs(lockedResult.center.y-2)<1e-12);
  console.log('PASS Open invalidation, typed hidden/unsupported/missing, and locked readable source on writable active layer');
  await context.close();
} finally { await browser.close(); }
