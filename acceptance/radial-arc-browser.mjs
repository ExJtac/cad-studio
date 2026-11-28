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
  page.setDefaultTimeout(6000);
  await page.goto(process.env.CAD_BASE_URL || 'http://127.0.0.1:5179/');
  await page.locator('#file-input').setInputFiles({
    name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m23-browser-seed.cadstudio'),
  });
  await page.getByTestId('entity-lens').waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('radius');
  await page.getByTestId('dimension-text-height').fill('1');
  const geometry = page.getByTestId('entity-lens').locator('.geometry');
  const box = await geometry.boundingBox();
  assert.ok(box);
  await page.mouse.click(box.x + box.width / 2, box.y + 1);
  await page.getByTestId('radial-segment-preview').waitFor();
  await page.locator('#coordinate-input').fill('5,12');
  await page.locator('#coordinate-input').press('Enter');
  await page.getByText('Radius dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  let saved = JSON.parse(await page.evaluate(() => window.testSaved));
  const radial = saved.entities.find(entity => entity.kind === 'dimension');
  assert.equal(saved.version, 12);
  assert.equal(radial.source.kind, 'polyline-arc');
  assert.deepEqual(radial.source.start, { x: 10, y: 0 });
  assert.deepEqual(radial.source.end, { x: 0, y: 0 });
  assert.equal(radial.source.bulge, .5);
  await page.locator('#undo').click();
  await page.locator('#command-input').fill('dimradius lens 5,12 1 2');
  await page.locator('#command-input').press('Enter');
  await page.getByText('Radius dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  saved = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(saved.entities.filter(entity => entity.kind === 'dimension').length, 1);
  assert.deepEqual(saved.entities.find(entity => entity.kind === 'dimension').source, radial.source);
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('radius');
  const arcBox = await page.getByTestId('entity-arc').locator('.geometry').boundingBox();
  assert.ok(arcBox);
  await page.mouse.click(arcBox.x + arcBox.width * .7071, arcBox.y + arcBox.height * .2929);
  await page.locator('[data-dimension-source="arc"]').waitFor();
  await page.getByTestId('dimension-arc-gap').fill('-1');
  await page.getByTestId('dimension-mode').selectOption('diameter');
  assert.equal(await page.locator('[data-dimension-source="arc"]').count(), 0);
  const circleBox = await page.getByTestId('entity-circle').locator('.geometry').boundingBox();
  assert.ok(circleBox);
  await page.mouse.click(circleBox.x + circleBox.width - 1, circleBox.y + circleBox.height / 2);
  await page.locator('[data-dimension-source="circle"]').waitFor();
  assert.equal(await page.getByTestId('dimension-arc-gap').isVisible(), false);
  await page.locator('#coordinate-input').fill('60,0');
  await page.locator('#coordinate-input').press('Enter');
  await page.getByText('Diameter dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  saved = JSON.parse(await page.evaluate(() => window.testSaved));
  const circleDimension = saved.entities.find(entity => entity.kind === 'dimension' && entity.mode === 'diameter');
  assert.equal(circleDimension.source.kind, 'circle');
  assert.deepEqual(circleDimension.extension, { enabled: true, gap: 0 });
  await page.getByTestId('tool-select').click();
  await page.locator('#fit').click();
  const radialEntity = saved.entities.find(entity => entity.kind === 'dimension' && entity.mode === 'radius');
  const line = page.getByTestId(`entity-${radialEntity.id}`).locator('.geometry polyline').first();
  const points = (await line.getAttribute('points')).split(' ').map(value => value.split(',').map(Number));
  const canvas = await page.locator('#drawing').boundingBox();
  await page.mouse.click(canvas.x + (points[0][0] + points[1][0]) / 2, canvas.y + (points[0][1] + points[1][1]) / 2);
  await page.getByTestId('edit-extension-gap').fill('1');
  await page.getByTestId('apply-geometry-edit').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  saved = JSON.parse(await page.evaluate(() => window.testSaved));
  const edited = saved.entities.find(entity => entity.id === radialEntity.id);
  assert.equal(edited.extension.gap, 1);
  assert.deepEqual(edited.source, radial.source);
  console.log('PASS actual curved snapshot selection and extension-gap Properties edit');
  console.log('PASS actual arc draft mode change hides stale invalid gap; circle creation uses default extension');
  console.log('PASS actual curved closed seam pick and 1-based numeric source select identical snapshot');
  await context.close();
} finally {
  await browser.close();
}
