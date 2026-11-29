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
    name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m25-browser-seed.cadstudio'),
  });
  await page.getByTestId('entity-circle').waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('angular-circle');
  await page.getByTestId('entity-circle').locator('.geometry').waitFor();
  const circle = await page.getByTestId('entity-circle').locator('.geometry').boundingBox();
  assert.ok(circle);
  await page.mouse.click(circle.x + circle.width - 1, circle.y + circle.height / 2);
  await page.getByTestId('angular-circle-ray-preview').first().waitFor({ state: 'attached' });
  for (const point of ['@0,25', '@10,10']) {
    await page.locator('#coordinate-input').fill(point);
    await page.locator('#coordinate-input').press('Enter');
  }
  await page.getByText('Angular dimension created.', { exact: true }).waitFor();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('angular-lines');
  const hit = async (id, fraction) => {
    const shape = page.getByTestId(`entity-${id}`).locator('.geometry');
    const point = await shape.evaluate((node, fraction) => {
      const p = node.getPointAtLength(node.getTotalLength() * fraction);
      return new DOMPoint(p.x, p.y).matrixTransform(node.getScreenCTM());
    }, fraction);
    await page.mouse.click(point.x, point.y);
  };
  await hit('horizontal', .2);
  await page.getByTestId('angular-line-preview').first().waitFor({ state: 'attached' });
  await hit('parallel', .2);
  assert.equal(await page.locator('#status').getAttribute('data-error'), 'true');
  assert.equal(await page.getByTestId('angular-line-preview').count(), 1);
  await hit('vertical', .8);
  assert.equal(await page.getByTestId('angular-line-preview').count(), 2);
  await page.locator('#coordinate-input').fill('@5,5');
  await page.locator('#coordinate-input').press('Enter');
  await page.getByText('Angular dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const drawing = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.equal(drawing.version, 16);
  const angles = drawing.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'angular');
  assert.equal(angles.length, 2);
  assert.ok(angles.some(entity => entity.source.kind === 'circle-angle' && entity.source.second.y === 25));
  assert.ok(angles.some(entity => entity.source.kind === 'line-pair'));
  const command = async value => {
    await page.locator('#command-input').fill(value);
    await page.locator('#command-input').press('Enter');
  };
  await command('dimangular lines mixed vertical-poly 80,5 1 2 1');
  await page.getByText('Angular dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const withIndexed = JSON.parse(await page.evaluate(() => window.testSaved));
  const indexed = withIndexed.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'angular').at(-1);
  assert.deepEqual(indexed.source.first, { start: { x: 70, y: 0 }, end: { x: 80, y: 0 } });
  assert.deepEqual(indexed.source.second, { start: { x: 75, y: -10 }, end: { x: 75, y: 10 } });
  await command('dimangular lines mixed vertical-poly 80,5 1 1 1');
  assert.equal(await page.locator('#status').getAttribute('data-error'), 'true');
  await command('dimangular lines mixed vertical-poly 80,5 1 2');
  assert.equal(await page.locator('#status').getAttribute('data-error'), 'true');
  await command('dimangular circle circle @20,0 @0,25 @10,10 1');
  await page.getByText('Angular dimension created.', { exact: true }).waitFor();
  await command('dimangular lines horizontal vertical @5,5 1');
  await page.getByText('Angular dimension created.', { exact: true }).waitFor();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const relative = JSON.parse(await page.evaluate(() => window.testSaved));
  const last = relative.entities.filter(entity => entity.kind === 'dimension' && entity.mode === 'angular').slice(-2);
  assert.equal(last[0].source.kind, 'circle-angle');
  assert.deepEqual(last[0].source.second, { x: 0, y: 25 });
  assert.deepEqual(last[0].placement, { x: 10, y: 10 });
  assert.equal(last[1].source.kind, 'line-pair');
  assert.deepEqual(last[1].placement, { x: 45, y: 5 });
  await page.locator('#new-native').click();
  const isolated = { ...relative, entities: [last[1]] };
  await page.locator('#file-input').setInputFiles({ name: 'line-angle.cadstudio', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(isolated)) });
  await page.locator('[data-kind="dimension"]').waitFor();
  await page.locator('#fit').click();
  await page.getByTestId('tool-select').click();
  const curve = page.locator('[data-kind="dimension"] .geometry path').first();
  const curvePoint = await curve.evaluate(path => {
    const point = path.getPointAtLength(path.getTotalLength() / 2);
    return new DOMPoint(point.x, point.y).matrixTransform(path.getScreenCTM());
  });
  await page.mouse.click(curvePoint.x, curvePoint.y);
  assert.match(await page.getByTestId('edit-first-start').inputValue(), /^30,\s*0$/);
  await page.getByTestId('edit-first-end').fill('60,0');
  await page.getByTestId('apply-geometry-edit').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  const edited = JSON.parse(await page.evaluate(() => window.testSaved));
  assert.deepEqual(edited.entities[0].source.first.end, { x: 60, y: 0 });
  await page.locator('#undo').click();
  await page.locator('#save-native').click();
  await page.getByText('Drawing saved.', { exact: true }).waitFor();
  assert.deepEqual(JSON.parse(await page.evaluate(() => window.testSaved)).entities[0].source.first.end, { x: 50, y: 0 });
  await page.locator('#file-input').setInputFiles({
    name: 'seed.cadstudio', mimeType: 'application/json', buffer: readFileSync('verification/m25-browser-seed.cadstudio'),
  });
  await page.getByTestId('entity-horizontal').waitFor({ state: 'attached' });
  await page.locator('#fit').click();
  await page.getByTestId('tool-dimension').click();
  await page.getByTestId('dimension-mode').selectOption('angular-lines');
  await hit('horizontal', .2);
  assert.equal(await page.getByTestId('angular-line-preview').count(), 1);
  await page.locator('#drawing-name').fill('Changed during pick');
  await page.locator('#drawing-name').dispatchEvent('change');
  assert.equal(await page.getByTestId('angular-line-preview').count(), 0);
  await hit('vertical', .8);
  assert.equal(await page.getByTestId('angular-line-preview').count(), 1);
  console.log('PASS unrelated edit invalidates first-pick draft and next edge starts a fresh draft');
  console.log('PASS circle/line picks, retry, relative anchors, ordered segment indexes, curved-edge rejection and line-pair Properties/undo');
  await context.close();
} finally {
  await browser.close();
}
