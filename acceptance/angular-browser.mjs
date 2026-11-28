import { launchBrowser } from './browser-launch.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const browser = await launchBrowser();
try {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    window.showSaveFilePicker = async () => ({ createWritable: async () => ({
      write: async value => { window.testSaved = value; }, close: async () => {}, abort: async () => {},
    }) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(process.env.CAD_BASE_URL || 'http://127.0.0.1:5179/');
  await page.locator('#file-input').setInputFiles({
    name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m23-browser-seed.cadstudio'),
  });
  await page.getByTestId('entity-lens').waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('angular-arc');
  await page.getByTestId('dimension-text-height').fill('1');
  await page.getByTestId('entity-lens').locator('.geometry').waitFor();
  const box = await page.getByTestId('entity-lens').locator('.geometry').boundingBox();
  assert.ok(box);
  await page.mouse.click(box.x + box.width / 2, box.y + 1);
  await page.getByTestId('radial-segment-preview').waitFor();
  await page.locator('#coordinate-input').fill('5,12');
  await page.locator('#coordinate-input').press('Enter');
  await page.getByText('Angular dimension created.', { exact: true }).waitFor();
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  await command('dimangular 0,0 10,0 0,10 10,10 2');
  await page.getByText('Angular dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  let drawing = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(drawing.version, 13);
  const angular = drawing.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'angular');
  assert.equal(angular.length, 2);
  assert.ok(angular.some(entity => entity.source.kind === 'polyline-arc' && entity.source.bulge === .5 && entity.source.start.x === 10));
  assert.ok(angular.some(entity => entity.source.kind === 'points'));
  await page.locator('#undo').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  drawing = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(drawing.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'angular').length, 1);
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('angular-points');
  await page.locator('#grid-snap').uncheck();
  await page.locator('#object-snap').uncheck();
  for (let i = 0; i < 3; i++) await page.locator('#zoom-out').click();
  const lens = await page.getByTestId('entity-lens').locator('.geometry').boundingBox();
  assert.ok(lens);
  const scale = lens.width / 10;
  const vertex = { x: lens.x, y: lens.y + lens.height / 2 };
  await page.mouse.click(vertex.x, vertex.y);
  await page.mouse.click(vertex.x + 10 * scale, vertex.y);
  await page.mouse.click(vertex.x, vertex.y - 10 * scale);
  await page.mouse.click(vertex.x + 10 * scale, vertex.y - 10 * scale);
  await page.getByText('Angular dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  drawing = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(drawing.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'angular').length, 2);
  await command('dimangular 0,0 @10,0 @-10,10 @10,0 1');
  await page.getByText('Angular dimension created.', { exact: true }).waitFor();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('angular-points');
  for (const point of ['0,0', '@10,0', '@-10,10', '@10,0']) {
    await page.locator('#coordinate-input').fill(point);
    await page.locator('#coordinate-input').press('Enter');
  }
  await page.getByText('Angular dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  drawing = JSON.parse(await page.evaluate(() => window.testSaved));
  const steps = drawing.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'angular').slice(-2);
  assert.equal(steps.length, 2);
  assert.deepEqual(steps[0].source, steps[1].source);
  assert.deepEqual(steps[0].placement, { x: 10, y: 10 });
  assert.deepEqual(steps[1].placement, steps[0].placement);
  await page.locator('#new-native').click();
  const isolated = { ...drawing, entities: [steps[1]] };
  await page.locator('#file-input').setInputFiles({ name: 'angular.cadstudio', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(isolated)) });
  await page.locator('[data-kind="dimension"]').waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-select').click();
  const curve = page.locator('[data-kind="dimension"] .geometry path').first();
  const hit = await curve.evaluate(path => {
    const point = path.getPointAtLength(path.getTotalLength() / 2);
    return new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM());
  });
  await page.mouse.click(hit.x, hit.y);
  assert.match(await page.getByTestId('edit-vertex').inputValue(), /^0,\s*0$/);
  await page.getByTestId('edit-text-height').fill('3');
  await page.getByTestId('apply-geometry-edit').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const edited = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(edited.entities[0].textHeight, 3);
  assert.deepEqual(edited.entities[0].source, steps[1].source);
  await page.locator('#undo').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.equal(JSON.parse(await page.evaluate(() => window.testSaved)).entities[0].textHeight, steps[1].textHeight);
  console.log('PASS actual angular arc selection, Properties edit and undo');
  console.log('PASS actual curved seam pick, numeric and four-pointer construction, sequential relative command/Coordinates parity, save and undo');
  await context.close();
} finally {
  await browser.close();
}
