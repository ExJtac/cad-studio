import { launchBrowser } from '../acceptance/browser-launch.mjs';
import assert from 'node:assert/strict';

const browser = await launchBrowser();
try {
  const context = await browser.newContext();
  const errors = [];
  context.on('page', page => page.on('pageerror', error => errors.push(String(error))));
  await context.addInitScript(() => {
    window.showSaveFilePicker = async () => ({
      createWritable: async () => ({
        write: async value => { window.testSaved = value; },
        close: async () => {},
        abort: async () => {},
      }),
    });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(process.env.CAD_BASE_URL || 'http://127.0.0.1:5179/');
  await page.getByTestId('grid-snap').uncheck();
  await page.getByTestId('object-snap').uncheck();
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  const save = async () => {
    await page.locator('#save-native').click();
    await page.getByText('Drawing saved.', {exact:true}).waitFor();
    return JSON.parse(await page.evaluate(() => window.testSaved));
  };
  await command('spline cv 2 0,0 5,5 10,0 weights 1 0.7071067811865476 1');
  await page.getByText('Spline created.', {exact:true}).waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-splinedit').click();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const path = page.getByTestId('entity-entity-1').locator('.geometry');
  const sourcePoint = await path.evaluate(element => {
    const point = element.getPointAtLength(element.getTotalLength()/2);
    return new DOMPoint(point.x, point.y).matrixTransform(element.getScreenCTM());
  });
  await page.mouse.click(sourcePoint.x, sourcePoint.y);
  const marker = await page.getByTestId('spline-control-point').first().evaluate(element =>
    new DOMPoint(Number(element.getAttribute('cx')), Number(element.getAttribute('cy'))).matrixTransform(element.getScreenCTM()));
  await page.mouse.click(marker.x, marker.y);
  await page.getByTestId('spline-edit-next').click();
  assert.equal(await page.getByTestId('spline-edit-index').inputValue(), '2');
  await page.getByTestId('spline-edit-previous').click();
  assert.equal(await page.getByTestId('spline-edit-index').inputValue(), '1');
  await page.getByTestId('spline-edit-operation').selectOption('weight');
  await page.getByTestId('spline-edit-value').fill('2');
  await page.getByTestId('spline-edit-preview').click();
  await page.getByTestId('spline-edit-candidate').waitFor({state:'attached'});
  await page.getByTestId('spline-edit-apply').click();
  let doc = await save();
  assert.equal(doc.entities.find(entity => entity.id === 'entity-1').weights[0], 2);
  const lastMarker = await page.getByTestId('spline-control-point').last().evaluate(element =>
    new DOMPoint(Number(element.getAttribute('cx')), Number(element.getAttribute('cy'))).matrixTransform(element.getScreenCTM()));
  const units = (lastMarker.x-marker.x)/10;
  await page.getByTestId('spline-edit-operation').selectOption('add-control');
  await page.mouse.click(marker.x+2*units,marker.y-2*units);
  await page.getByTestId('spline-edit-candidate').waitFor({state:'attached'});
  await page.getByTestId('spline-edit-apply').click();
  doc = await save();
  let added = doc.entities.find(entity => entity.id === 'entity-1');
  assert.equal(added.controlPoints.length,4);
  assert.ok(Math.abs(added.controlPoints[1].x-2)<1/units && Math.abs(added.controlPoints[1].y-2)<1/units);
  assert.deepEqual(added.knots,[0,0,0,.25,1,1,1]);
  await page.getByTestId('spline-edit-operation').selectOption('move-control');
  await page.getByTestId('spline-edit-next').click();
  await page.mouse.click(marker.x+3*units,marker.y-2*units);
  await page.getByTestId('spline-edit-candidate').waitFor({state:'attached'});
  await page.getByTestId('spline-edit-cancel').click();
  doc = await save();
  assert.deepEqual(doc.entities.find(entity => entity.id === 'entity-1'),added);
  await page.mouse.click(marker.x+3*units,marker.y-2*units);
  await page.getByTestId('spline-edit-apply').click();
  doc = await save();
  const moved = doc.entities.find(entity => entity.id === 'entity-1');
  assert.ok(Math.abs(moved.controlPoints[1].x-3)<1/units && Math.abs(moved.controlPoints[1].y-2)<1/units);
  await command('splinedit entity-1 delete 2');
  await command('splinedit entity-1 add 1 2,2');
  doc = await save();
  assert.equal(doc.entities.find(entity => entity.id === 'entity-1').controlPoints.length, 4);
  await command('splinedit entity-1 move 2 3,2');
  doc = await save();
  assert.deepEqual(doc.entities.find(entity => entity.id === 'entity-1').controlPoints[1], {x:3,y:2});
  await command('splinedit entity-1 delete 2');
  doc = await save();
  assert.equal(doc.entities.find(entity => entity.id === 'entity-1').controlPoints.length, 3);
  await command('splinedit entity-1 refine 0.4');
  doc = await save();
  assert.equal(doc.entities.find(entity => entity.id === 'entity-1').controlPoints.length, 4);
  await command('splinedit entity-1 elevate 4');
  doc = await save();
  assert.equal(doc.entities.find(entity => entity.id === 'entity-1').degree, 4);
  await command('splinedit entity-1 reverse');
  doc = await save();
  let spline = doc.entities.find(entity => entity.id === 'entity-1');
  assert.deepEqual(spline.controlPoints[0], {x:10,y:0});
  const beforeStale = spline;
  await command('spline fit uniform 0,0 1,1 2,0 3,1');
  await command('splinedit entity-2 purge');
  doc = await save();
  spline = doc.entities.find(entity => entity.id === 'entity-2');
  assert.equal(spline.fit, undefined);
  assert.equal(spline.kind, 'spline');
  await page.getByTestId('tool-splinedit').click();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const again = await page.getByTestId('entity-entity-1').locator('.geometry').evaluate(element => {
    const point = element.getPointAtLength(element.getTotalLength()/2);
    return new DOMPoint(point.x,point.y).matrixTransform(element.getScreenCTM());
  });
  await page.mouse.click(again.x,again.y);
  await page.getByTestId('spline-edit-operation').selectOption('weight');
  await page.getByTestId('spline-edit-value').fill('3');
  await page.getByTestId('spline-edit-preview').click();
  await page.getByTestId('spline-edit-candidate').waitFor({state:'attached'});
  await command('line 20,20 30,30');
  await page.getByTestId('spline-edit-candidate').waitFor({state:'detached'});
  await page.keyboard.press('Escape');
  doc = await save();
  assert.deepEqual(doc.entities.find(entity => entity.id === 'entity-1'),beforeStale);
  const imported = {...beforeStale, id:'imported', exchange:{fitPoints:[{x:0,y:0},{x:1,y:1}], normalZ:-1, fitTolerance:.1, knotTolerance:.002, controlTolerance:.003, startTangent:{x:1,y:0}, endTangent:{x:0,y:1}}};
  const importedSeed = {...doc, name:'Imported spline', entities:[imported]};
  await page.locator('#file-input').setInputFiles({name:'imported.cadstudio',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(importedSeed))});
  await page.getByText('Opened "Imported spline".',{exact:true}).waitFor();
  await page.locator('#fit').click();
  const importedPoint = await page.getByTestId('entity-imported').locator('.geometry').evaluate(element => {
    const point=element.getPointAtLength(element.getTotalLength()/2);
    return new DOMPoint(point.x,point.y).matrixTransform(element.getScreenCTM());
  });
  await page.mouse.click(importedPoint.x,importedPoint.y);
  await page.getByTestId('apply-geometry-edit').click();
  doc=await save();assert.deepEqual(doc.entities[0],imported);
  const changedWeights=[...imported.weights];changedWeights[0]=3;
  await page.locator('#edit-spline-weights').fill(changedWeights.join(' '));
  await page.getByTestId('apply-geometry-edit').click();
  doc=await save();assert.deepEqual(doc.entities[0].exchange,{fitPoints:[],normalZ:-1,knotTolerance:.002,controlTolerance:.003});
  await page.locator('#undo').click();doc=await save();assert.deepEqual(doc.entities[0],imported);
  assert.deepEqual(errors, []);
  console.log('PASS pointer control selection/preview/apply and eight numeric editing operations');
  await context.close();
} finally {
  await browser.close();
}
